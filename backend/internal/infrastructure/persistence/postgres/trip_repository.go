package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/trip"
)

type TripRepository struct {
	pool *pgxpool.Pool
}

func NewTripRepository(pool *pgxpool.Pool) *TripRepository {
	return &TripRepository{pool: pool}
}

type dbQuerier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func (r *TripRepository) LoadTripAggregateReadOnly(ctx context.Context, ownerUserID uuid.UUID) (*domain.TripAggregate, error) {
	tr, err := loadTripWithDays(ctx, r.pool, ownerUserID)
	if err != nil {
		return nil, err
	}
	items, err := loadTripItems(ctx, r.pool, tr.ID())
	if err != nil {
		return nil, err
	}
	return &domain.TripAggregate{
		Trip:  tr,
		Items: items,
	}, nil
}

func (r *TripRepository) UpdateTripWithDayChanges(
	ctx context.Context,
	ownerUserID uuid.UUID,
	expectedVersion int,
	patch domain.TripPatch,
	now time.Time,
) (*domain.Trip, []*domain.TripItem, error) {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, nil, fmt.Errorf("begin update trip tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	tr, err := loadTripWithDaysForUpdate(ctx, tx, ownerUserID)
	if err != nil {
		return nil, nil, err
	}
	if tr.Version() != expectedVersion {
		return nil, nil, domain.ErrVersionConflict
	}

	oldDayOrder := dayIDsOf(tr.Days())
	res, err := tr.ApplyPartialUpdate(patch, now)
	if err != nil {
		return nil, nil, err
	}

	var affected []*domain.TripItem
	if len(res.RemovedDayIDs) > 0 {
		items, err := loadTripItems(ctx, tx, tr.ID())
		if err != nil {
			return nil, nil, err
		}
		for _, it := range items {
			if it.TruncateStayForRemovedDays(oldDayOrder, res.RemovedDayIDs, now) {
				if err := persistAdjustedItem(ctx, tx, it); err != nil {
					return nil, nil, err
				}
				affected = append(affected, it)
			}
		}
		if _, err := tx.Exec(ctx, `DELETE FROM trip_days WHERE trip_id = $1 AND id = ANY($2::uuid[])`, tr.ID(), uuidStrings(res.RemovedDayIDs)); err != nil {
			return nil, nil, fmt.Errorf("delete shrunk trip days: %w", err)
		}
	}

	for _, d := range res.AddedDays {
		if _, err := tx.Exec(ctx, `
			INSERT INTO trip_days (id, trip_id, day_number, theme_title, created_at, updated_at)
			VALUES ($1, $2, $3, $4, $5, $6)
		`, d.ID(), tr.ID(), d.DayNumber(), d.ThemeTitle(), d.CreatedAt(), d.UpdatedAt()); err != nil {
			return nil, nil, fmt.Errorf("insert added trip day: %w", err)
		}
	}

	tag, err := tx.Exec(ctx, `
		UPDATE trips
		SET title = $2,
		    budget_currency = $3,
		    budget_amount = $4,
		    start_date = $5,
		    version = version + 1,
		    updated_at = $6
		WHERE id = $1 AND version = $7
	`, tr.ID(), tr.Title(), string(tr.BudgetCurrency()), tr.BudgetAmount(), tr.StartDate(), tr.UpdatedAt(), expectedVersion)
	if err != nil {
		return nil, nil, fmt.Errorf("update trip: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return nil, nil, domain.ErrVersionConflict
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, nil, fmt.Errorf("commit update trip tx: %w", err)
	}
	return tr, affected, nil
}

func (r *TripRepository) UpdateDayTheme(ctx context.Context, ownerUserID, dayID uuid.UUID, themeTitle string, now time.Time) (*domain.TripDay, error) {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	tr, err := loadTripWithDays(ctx, r.pool, ownerUserID)
	if err != nil {
		return nil, err
	}
	var target *domain.TripDay
	for _, d := range tr.Days() {
		if d.ID() == dayID {
			target = d
			break
		}
	}
	if target == nil {
		return nil, domain.ErrDayNotFound
	}
	if err := target.UpdateTheme(themeTitle, now); err != nil {
		return nil, err
	}

	tag, err := r.pool.Exec(ctx, `
		UPDATE trip_days
		SET theme_title = $3, updated_at = $4
		WHERE id = $1 AND trip_id = $2
	`, dayID, tr.ID(), target.ThemeTitle(), target.UpdatedAt())
	if err != nil {
		return nil, fmt.Errorf("update day theme: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return nil, domain.ErrDayNotFound
	}
	return target, nil
}

func (r *TripRepository) DeleteDayAndAdjustItems(ctx context.Context, ownerUserID, dayID uuid.UUID, now time.Time) ([]*domain.TripDay, []*domain.TripItem, error) {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, nil, fmt.Errorf("begin delete day tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	tr, err := loadTripWithDaysForUpdate(ctx, tx, ownerUserID)
	if err != nil {
		return nil, nil, err
	}

	var deletedDayNum int
	for _, d := range tr.Days() {
		if d.ID() == dayID {
			deletedDayNum = d.DayNumber()
			break
		}
	}
	if deletedDayNum == 0 {
		return nil, nil, domain.ErrDayNotFound
	}

	oldDayOrder := dayIDsOf(tr.Days())
	if err := tr.RemoveDay(dayID, now); err != nil {
		return nil, nil, err
	}

	items, err := loadTripItems(ctx, tx, tr.ID())
	if err != nil {
		return nil, nil, err
	}
	var affected []*domain.TripItem
	for _, it := range items {
		if it.TruncateStayForRemovedDays(oldDayOrder, []uuid.UUID{dayID}, now) {
			if err := persistAdjustedItem(ctx, tx, it); err != nil {
				return nil, nil, err
			}
			affected = append(affected, it)
		}
	}

	// Safe to delete day now that all referencing trip_items have been updated (ON DELETE RESTRICT).
	if _, err := tx.Exec(ctx, `DELETE FROM trip_days WHERE id = $1 AND trip_id = $2`, dayID, tr.ID()); err != nil {
		return nil, nil, fmt.Errorf("delete trip day: %w", err)
	}

	// Single-statement renumber relies on DEFERRABLE INITIALLY DEFERRED uq_trip_days_trip_day_number.
	if _, err := tx.Exec(ctx, `
		UPDATE trip_days
		SET day_number = day_number - 1, updated_at = $3
		WHERE trip_id = $1 AND day_number > $2
	`, tr.ID(), deletedDayNum, now.UTC()); err != nil {
		return nil, nil, fmt.Errorf("renumber trip days: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, nil, fmt.Errorf("commit delete day tx: %w", err)
	}
	return tr.Days(), affected, nil
}

func (r *TripRepository) CreateItemIdempotent(ctx context.Context, ownerUserID uuid.UUID, params domain.CreateItemParams, now time.Time) (*domain.TripItem, error) {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin create item tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	tr, err := loadTripWithDaysForUpdate(ctx, tx, ownerUserID)
	if err != nil {
		return nil, err
	}
	params.TripID = tr.ID()

	item, err := domain.NewTripItem(params, dayIDsOf(tr.Days()), now)
	if err != nil {
		return nil, err
	}

	mainLocJSON, err := marshalNullableJSON(item.MainLocation())
	if err != nil {
		return nil, err
	}
	destLocJSON, err := marshalNullableJSON(item.DestinationLocation())
	if err != nil {
		return nil, err
	}
	openSlotsJSON, err := json.Marshal(item.OpenSlots())
	if err != nil {
		return nil, err
	}
	backupsJSON, err := json.Marshal(item.BackupLocations())
	if err != nil {
		return nil, err
	}

	var perCapAmt *float64
	var perCapCur *string
	if pc := item.PerCapita(); pc != nil {
		a := pc.Amount
		c := string(pc.Currency)
		perCapAmt, perCapCur = &a, &c
	}

	var spendAmt *float64
	var spendCur, stayMode *string
	nightlyJSON := []byte("[]")
	if sp := item.EstimatedSpend(); sp != nil {
		a := sp.Amount
		c := string(sp.Currency)
		spendAmt, spendCur = &a, &c
		if sp.StayMode != nil {
			m := string(*sp.StayMode)
			stayMode = &m
		}
		if len(sp.NightlyAmounts) > 0 {
			nightlyJSON, err = json.Marshal(sp.NightlyAmounts)
			if err != nil {
				return nil, err
			}
		}
	}

	var insertedID uuid.UUID
	err = tx.QueryRow(ctx, `
		INSERT INTO trip_items (
			id, trip_id, category, name, day_id, checkout_day_id,
			main_location, destination_location, open_slots, closed_days,
			policy_check_in_time, policy_check_out_time, planned_start_time, planned_end_time,
			suggested_duration_min, rating, per_capita_amount, per_capita_currency,
			estimated_spend_amount, estimated_spend_currency, stay_spend_mode, stay_nightly_amounts,
			backup_locations, cover_media_id, content_blocks, version, created_at, updated_at
		) VALUES (
			$1, $2, $3, $4, $5, $6,
			$7::jsonb, $8::jsonb, $9::jsonb, $10,
			$11, $12, $13, $14,
			$15, $16, $17, $18,
			$19, $20, $21, $22::jsonb,
			$23::jsonb, $24, $25::jsonb, $26, $27, $28
		)
		ON CONFLICT (id) DO NOTHING
		RETURNING id
	`,
		item.ID(), item.TripID(), string(item.Category()), item.Name(), item.DayID(), item.CheckoutDayID(),
		mainLocJSON, destLocJSON, string(openSlotsJSON), item.ClosedDays(),
		item.PolicyCheckInTime(), item.PolicyCheckOutTime(), item.PlannedStartTime(), item.PlannedEndTime(),
		item.SuggestedDurationMin(), item.Rating(), perCapAmt, perCapCur,
		spendAmt, spendCur, stayMode, string(nightlyJSON),
		string(backupsJSON), item.CoverMediaID(), string(item.ContentBlocks()), item.Version(), item.CreatedAt(), item.UpdatedAt(),
	).Scan(&insertedID)

	if errors.Is(err, pgx.ErrNoRows) {
		// Conflict on primary key id: check ownership for natural idempotency vs cross-user conflict (30005)
		existing, errFind := loadSingleItemByID(ctx, tx, item.ID())
		if errFind != nil {
			return nil, fmt.Errorf("load conflicting item: %w", errFind)
		}
		if existing.TripID() != tr.ID() {
			return nil, domain.ErrItemIDConflict
		}
		if err := markMediaAttachedTx(ctx, tx, tr.ID(), existing.ReferencedMediaIDs()); err != nil {
			return nil, err
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, fmt.Errorf("commit idempotent item tx: %w", err)
		}
		return existing, nil
	}
	if err != nil {
		return nil, fmt.Errorf("insert trip item: %w", err)
	}

	if err := markMediaAttachedTx(ctx, tx, tr.ID(), item.ReferencedMediaIDs()); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit create item tx: %w", err)
	}
	return item, nil
}

func (r *TripRepository) PatchItemPartialWithOptimisticLock(
	ctx context.Context,
	ownerUserID, itemID uuid.UUID,
	expectedVersion int,
	patch domain.ItemPatch,
	now time.Time,
) (*domain.TripItem, error) {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin patch item tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	tr, err := loadTripWithDaysForUpdate(ctx, tx, ownerUserID)
	if err != nil {
		return nil, err
	}

	existing, err := loadSingleItemByTripAndID(ctx, tx, tr.ID(), itemID)
	if err != nil {
		return nil, err
	}
	if existing.Version() != expectedVersion {
		return nil, domain.ErrVersionConflict
	}

	if err := existing.ApplyPatch(patch, dayIDsOf(tr.Days()), now); err != nil {
		return nil, err
	}

	query, args, err := buildPartialItemUpdateSQL(existing, patch, expectedVersion)
	if err != nil {
		return nil, err
	}

	tag, err := tx.Exec(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("execute partial item update: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return nil, domain.ErrVersionConflict
	}

	if patch.CoverMediaID.IsSet || patch.ContentBlocks.IsSet {
		if err := markMediaAttachedTx(ctx, tx, tr.ID(), existing.ReferencedMediaIDs()); err != nil {
			return nil, err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit patch item tx: %w", err)
	}
	return existing, nil
}

// buildPartialItemUpdateSQL builds an explicit column-masked UPDATE so omitted fields
// (especially content_blocks TOAST column) are never rewritten.
func buildPartialItemUpdateSQL(item *domain.TripItem, patch domain.ItemPatch, expectedVersion int) (string, []any, error) {
	setClauses := make([]string, 0, 16)
	args := make([]any, 0, 20)
	addCol := func(expr string, val any) {
		args = append(args, val)
		setClauses = append(setClauses, fmt.Sprintf("%s = $%d", expr, len(args)))
	}
	addJSONCol := func(col string, val any) {
		args = append(args, val)
		setClauses = append(setClauses, fmt.Sprintf("%s = $%d::jsonb", col, len(args)))
	}

	if patch.Name.IsSet {
		addCol("name", item.Name())
	}
	if patch.DayID.IsSet {
		addCol("day_id", item.DayID())
		// Unscheduling stay clears checkout_day_id too
		if item.DayID() == nil && !patch.CheckoutDayID.IsSet {
			addCol("checkout_day_id", item.CheckoutDayID())
		}
	}
	if patch.CheckoutDayID.IsSet {
		addCol("checkout_day_id", item.CheckoutDayID())
	}
	if patch.MainLocation.IsSet {
		b, err := marshalNullableJSON(item.MainLocation())
		if err != nil {
			return "", nil, err
		}
		addJSONCol("main_location", b)
	}
	if patch.DestinationLocation.IsSet {
		b, err := marshalNullableJSON(item.DestinationLocation())
		if err != nil {
			return "", nil, err
		}
		addJSONCol("destination_location", b)
	}
	if patch.OpenSlots.IsSet {
		b, err := json.Marshal(item.OpenSlots())
		if err != nil {
			return "", nil, err
		}
		addJSONCol("open_slots", string(b))
	}
	if patch.ClosedDays.IsSet {
		addCol("closed_days", item.ClosedDays())
	}
	if patch.PolicyCheckInTime.IsSet {
		addCol("policy_check_in_time", item.PolicyCheckInTime())
	}
	if patch.PolicyCheckOutTime.IsSet {
		addCol("policy_check_out_time", item.PolicyCheckOutTime())
	}
	if patch.PlannedStartTime.IsSet {
		addCol("planned_start_time", item.PlannedStartTime())
	}
	if patch.PlannedEndTime.IsSet {
		addCol("planned_end_time", item.PlannedEndTime())
	}
	if patch.SuggestedDurationMin.IsSet {
		addCol("suggested_duration_min", item.SuggestedDurationMin())
	}
	if patch.Rating.IsSet {
		addCol("rating", item.Rating())
	}
	if patch.PerCapita.IsSet {
		var amt *float64
		var cur *string
		if pc := item.PerCapita(); pc != nil {
			a, c := pc.Amount, string(pc.Currency)
			amt, cur = &a, &c
		}
		addCol("per_capita_amount", amt)
		addCol("per_capita_currency", cur)
	}
	if patch.EstimatedSpend.IsSet {
		var amt *float64
		var cur, mode *string
		nightlyJSON := []byte("[]")
		if sp := item.EstimatedSpend(); sp != nil {
			a, c := sp.Amount, string(sp.Currency)
			amt, cur = &a, &c
			if sp.StayMode != nil {
				m := string(*sp.StayMode)
				mode = &m
			}
			if len(sp.NightlyAmounts) > 0 {
				var err error
				nightlyJSON, err = json.Marshal(sp.NightlyAmounts)
				if err != nil {
					return "", nil, err
				}
			}
		}
		addCol("estimated_spend_amount", amt)
		addCol("estimated_spend_currency", cur)
		addCol("stay_spend_mode", mode)
		addJSONCol("stay_nightly_amounts", string(nightlyJSON))
	}
	if patch.BackupLocations.IsSet {
		b, err := json.Marshal(item.BackupLocations())
		if err != nil {
			return "", nil, err
		}
		addJSONCol("backup_locations", string(b))
	}
	if patch.CoverMediaID.IsSet {
		addCol("cover_media_id", item.CoverMediaID())
	}
	if patch.ContentBlocks.IsSet {
		addJSONCol("content_blocks", string(item.ContentBlocks()))
	}

	setClauses = append(setClauses, "version = version + 1")
	addCol("updated_at", item.UpdatedAt())

	args = append(args, item.ID(), item.TripID(), expectedVersion)
	idIdx := len(args) - 2
	tripIdx := len(args) - 1
	verIdx := len(args)

	sql := fmt.Sprintf(
		"UPDATE trip_items SET %s WHERE id = $%d AND trip_id = $%d AND version = $%d",
		strings.Join(setClauses, ", "),
		idIdx, tripIdx, verIdx,
	)
	return sql, args, nil
}

func (r *TripRepository) DeleteItem(ctx context.Context, ownerUserID, itemID uuid.UUID) error {
	tag, err := r.pool.Exec(ctx, `
		DELETE FROM trip_items ti
		USING trips tr
		WHERE ti.trip_id = tr.id AND tr.owner_user_id = $1 AND ti.id = $2
	`, ownerUserID, itemID)
	if err != nil {
		return fmt.Errorf("delete trip item: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return domain.ErrItemNotFound
	}
	return nil
}

func (r *TripRepository) BatchScheduleItems(
	ctx context.Context,
	ownerUserID uuid.UUID,
	targetDayID *uuid.UUID,
	itemIDs []uuid.UUID,
	now time.Time,
) ([]*domain.TripItem, error) {
	if len(itemIDs) == 0 || len(itemIDs) > 100 {
		return nil, domain.ErrInvalidItemName
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin batch schedule tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	tr, err := loadTripWithDaysForUpdate(ctx, tx, ownerUserID)
	if err != nil {
		return nil, err
	}
	dayOrder := dayIDsOf(tr.Days())
	targetIdx := -1
	if targetDayID != nil {
		for i, d := range dayOrder {
			if d == *targetDayID {
				targetIdx = i
				break
			}
		}
		if targetIdx < 0 {
			return nil, domain.ErrDayNotFound
		}
	}

	items, err := loadItemsByIDs(ctx, tx, tr.ID(), itemIDs)
	if err != nil {
		return nil, err
	}

	affected := make([]*domain.TripItem, 0, len(items))
	for _, it := range items {
		if targetDayID == nil {
			patch := domain.ItemPatch{
				DayID: domain.Set[*uuid.UUID](nil),
			}
			if it.Category().SupportsMultiDayRange() {
				patch.CheckoutDayID = domain.Set[*uuid.UUID](nil)
			}
			if err := it.ApplyPatch(patch, dayOrder, now); err != nil {
				return nil, err
			}
		} else {
			patch := domain.ItemPatch{
				DayID: domain.Set(targetDayID),
			}
			if it.Category().IsStay() {
				// Preserve existing span length when moving stay, or default to next day if available
				spanNights := 1
				if it.DayID() != nil && it.CheckoutDayID() != nil {
					oldIn, oldOut := -1, -1
					for idx, d := range dayOrder {
						if d == *it.DayID() {
							oldIn = idx
						}
						if d == *it.CheckoutDayID() {
							oldOut = idx
						}
					}
					if oldIn >= 0 && oldOut > oldIn {
						spanNights = oldOut - oldIn
					}
				}
				outIdx := targetIdx + spanNights
				if outIdx >= len(dayOrder) {
					outIdx = len(dayOrder) - 1
				}
				var checkoutPtr *uuid.UUID
				if outIdx > targetIdx {
					id := dayOrder[outIdx]
					checkoutPtr = &id
				}
				patch.CheckoutDayID = domain.Set(checkoutPtr)
				nights := outIdx - targetIdx
				if nights < 1 {
					nights = 1
				}
				if synced := domain.SyncNightlySpendForNights(it.EstimatedSpend(), nights); synced != it.EstimatedSpend() {
					patch.EstimatedSpend = domain.Set(synced)
				}
			} else if it.Category().IsTransport() {
				// Preserve existing cross-day span when moving a multi-day transport; default new assignments to single-day
				spanDays := 0
				if it.DayID() != nil && it.CheckoutDayID() != nil {
					oldIn, oldOut := -1, -1
					for idx, d := range dayOrder {
						if d == *it.DayID() {
							oldIn = idx
						}
						if d == *it.CheckoutDayID() {
							oldOut = idx
						}
					}
					if oldIn >= 0 && oldOut > oldIn {
						spanDays = oldOut - oldIn
					}
				}
				var endPtr *uuid.UUID
				if spanDays > 0 {
					outIdx := targetIdx + spanDays
					if outIdx >= len(dayOrder) {
						outIdx = len(dayOrder) - 1
					}
					if outIdx > targetIdx {
						id := dayOrder[outIdx]
						endPtr = &id
					}
				}
				patch.CheckoutDayID = domain.Set(endPtr)
			}
			if err := it.ApplyPatch(patch, dayOrder, now); err != nil {
				return nil, err
			}
		}

		if err := persistAdjustedItem(ctx, tx, it); err != nil {
			return nil, err
		}
		affected = append(affected, it)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit batch schedule tx: %w", err)
	}
	return affected, nil
}

// --- Internal SQL helpers ---

func loadTripWithDays(ctx context.Context, q dbQuerier, ownerUserID uuid.UUID) (*domain.Trip, error) {
	return loadTripWithDaysLocking(ctx, q, ownerUserID, false)
}

func loadTripWithDaysForUpdate(ctx context.Context, tx pgx.Tx, ownerUserID uuid.UUID) (*domain.Trip, error) {
	return loadTripWithDaysLocking(ctx, tx, ownerUserID, true)
}

func loadTripWithDaysLocking(ctx context.Context, q dbQuerier, ownerUserID uuid.UUID, forUpdate bool) (*domain.Trip, error) {
	var (
		id, ownerID    uuid.UUID
		title, cur     string
		budgetAmount   *float64
		startDate      *time.Time
		version        int
		createdAt      time.Time
		updatedAt      time.Time
	)
	query := `
		SELECT id, owner_user_id, title, budget_currency, budget_amount, start_date, version, created_at, updated_at
		FROM trips
		WHERE owner_user_id = $1
	`
	if forUpdate {
		query += ` FOR UPDATE`
	}
	err := q.QueryRow(ctx, query, ownerUserID).Scan(&id, &ownerID, &title, &cur, &budgetAmount, &startDate, &version, &createdAt, &updatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, domain.ErrTripNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("load trip: %w", err)
	}

	var startDateStr *string
	if startDate != nil {
		s := startDate.Format("2006-01-02")
		startDateStr = &s
	}

	rows, err := q.Query(ctx, `
		SELECT id, trip_id, day_number, theme_title, created_at, updated_at
		FROM trip_days
		WHERE trip_id = $1
		ORDER BY day_number ASC
	`, id)
	if err != nil {
		return nil, fmt.Errorf("load trip days: %w", err)
	}
	defer rows.Close()

	var days []*domain.TripDay
	for rows.Next() {
		var (
			dID, tID       uuid.UUID
			dayNum         int
			theme          string
			dCreated, dUpd time.Time
		)
		if err := rows.Scan(&dID, &tID, &dayNum, &theme, &dCreated, &dUpd); err != nil {
			return nil, fmt.Errorf("scan trip day: %w", err)
		}
		days = append(days, domain.RehydrateTripDay(dID, tID, dayNum, theme, dCreated, dUpd))
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	return domain.RehydrateTrip(id, ownerID, title, domain.CurrencyCode(cur), budgetAmount, startDateStr, version, days, createdAt, updatedAt), nil
}

const selectItemCols = `
	id, trip_id, category, name, day_id, checkout_day_id,
	main_location, destination_location, open_slots, closed_days,
	policy_check_in_time, policy_check_out_time, planned_start_time, planned_end_time,
	suggested_duration_min, rating, per_capita_amount, per_capita_currency,
	estimated_spend_amount, estimated_spend_currency, stay_spend_mode, stay_nightly_amounts,
	backup_locations, cover_media_id, content_blocks, version, created_at, updated_at
`

func loadTripItems(ctx context.Context, q dbQuerier, tripID uuid.UUID) ([]*domain.TripItem, error) {
	rows, err := q.Query(ctx, `SELECT `+selectItemCols+` FROM trip_items WHERE trip_id = $1 ORDER BY created_at DESC`, tripID)
	if err != nil {
		return nil, fmt.Errorf("load trip items: %w", err)
	}
	defer rows.Close()
	return scanTripItems(rows)
}

func loadItemsByIDs(ctx context.Context, q dbQuerier, tripID uuid.UUID, ids []uuid.UUID) ([]*domain.TripItem, error) {
	rows, err := q.Query(ctx, `SELECT `+selectItemCols+` FROM trip_items WHERE trip_id = $1 AND id = ANY($2::uuid[])`, tripID, uuidStrings(ids))
	if err != nil {
		return nil, fmt.Errorf("load items by ids: %w", err)
	}
	defer rows.Close()
	return scanTripItems(rows)
}

func loadSingleItemByTripAndID(ctx context.Context, q dbQuerier, tripID, itemID uuid.UUID) (*domain.TripItem, error) {
	row := q.QueryRow(ctx, `SELECT `+selectItemCols+` FROM trip_items WHERE trip_id = $1 AND id = $2`, tripID, itemID)
	it, err := scanTripItemRow(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, domain.ErrItemNotFound
	}
	return it, err
}

func loadSingleItemByID(ctx context.Context, q dbQuerier, itemID uuid.UUID) (*domain.TripItem, error) {
	row := q.QueryRow(ctx, `SELECT `+selectItemCols+` FROM trip_items WHERE id = $1`, itemID)
	it, err := scanTripItemRow(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, domain.ErrItemNotFound
	}
	return it, err
}

func scanTripItems(rows pgx.Rows) ([]*domain.TripItem, error) {
	var items []*domain.TripItem
	for rows.Next() {
		it, err := scanTripItemRow(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, it)
	}
	return items, rows.Err()
}

type rowScanner interface {
	Scan(dest ...any) error
}

func scanTripItemRow(row rowScanner) (*domain.TripItem, error) {
	var (
		id, tripID                         uuid.UUID
		catStr, name                       string
		dayID, checkoutDayID, coverMediaID *uuid.UUID
		mainLocRaw, destLocRaw             []byte
		openSlotsRaw                       []byte
		closedDays                         []int16
		policyIn, policyOut                string
		plannedStart, plannedEnd           string
		suggestedDur                       *int
		rating                             *float64
		perCapAmt                          *float64
		perCapCur                          *string
		spendAmt                           *float64
		spendCur, stayMode                 *string
		nightlyRaw, backupsRaw, blocksRaw  []byte
		version                            int
		createdAt, updatedAt               time.Time
	)

	err := row.Scan(
		&id, &tripID, &catStr, &name, &dayID, &checkoutDayID,
		&mainLocRaw, &destLocRaw, &openSlotsRaw, &closedDays,
		&policyIn, &policyOut, &plannedStart, &plannedEnd,
		&suggestedDur, &rating, &perCapAmt, &perCapCur,
		&spendAmt, &spendCur, &stayMode, &nightlyRaw,
		&backupsRaw, &coverMediaID, &blocksRaw, &version, &createdAt, &updatedAt,
	)
	if err != nil {
		return nil, err
	}

	var mainLoc, destLoc *domain.ConfirmedLocation
	if len(mainLocRaw) > 0 && string(mainLocRaw) != "null" {
		var l domain.ConfirmedLocation
		if err := json.Unmarshal(mainLocRaw, &l); err != nil {
			return nil, fmt.Errorf("unmarshal main_location: %w", err)
		}
		mainLoc = &l
	}
	if len(destLocRaw) > 0 && string(destLocRaw) != "null" {
		var l domain.ConfirmedLocation
		if err := json.Unmarshal(destLocRaw, &l); err != nil {
			return nil, fmt.Errorf("unmarshal destination_location: %w", err)
		}
		destLoc = &l
	}

	var openSlots []domain.TimeSlot
	if len(openSlotsRaw) > 0 {
		_ = json.Unmarshal(openSlotsRaw, &openSlots)
	}
	var backups []domain.BackupLocation
	if len(backupsRaw) > 0 {
		_ = json.Unmarshal(backupsRaw, &backups)
	}

	var perCapita *domain.PerCapitaCost
	if perCapAmt != nil && perCapCur != nil {
		perCapita = &domain.PerCapitaCost{
			Amount:   *perCapAmt,
			Currency: domain.CurrencyCode(*perCapCur),
		}
	}

	var spend *domain.EstimatedSpend
	if spendAmt != nil && spendCur != nil {
		spend = &domain.EstimatedSpend{
			Amount:   *spendAmt,
			Currency: domain.CurrencyCode(*spendCur),
		}
		if stayMode != nil {
			m := domain.StaySpendMode(*stayMode)
			spend.StayMode = &m
		}
		if len(nightlyRaw) > 0 && string(nightlyRaw) != "[]" && string(nightlyRaw) != "null" {
			var arr []*float64
			if json.Unmarshal(nightlyRaw, &arr) == nil {
				spend.NightlyAmounts = arr
			}
		}
	}

	return domain.RehydrateTripItem(
		id, tripID, domain.Category(catStr), name, dayID, checkoutDayID,
		mainLoc, destLoc, openSlots, closedDays,
		policyIn, policyOut, plannedStart, plannedEnd,
		suggestedDur, rating, perCapita, spend,
		backups, coverMediaID, json.RawMessage(blocksRaw), version, createdAt, updatedAt,
	), nil
}

func persistAdjustedItem(ctx context.Context, tx pgx.Tx, it *domain.TripItem) error {
	var spendAmt *float64
	var spendCur, stayMode *string
	nightlyJSON := []byte("[]")
	if sp := it.EstimatedSpend(); sp != nil {
		a, c := sp.Amount, string(sp.Currency)
		spendAmt, spendCur = &a, &c
		if sp.StayMode != nil {
			m := string(*sp.StayMode)
			stayMode = &m
		}
		if len(sp.NightlyAmounts) > 0 {
			var err error
			nightlyJSON, err = json.Marshal(sp.NightlyAmounts)
			if err != nil {
				return err
			}
		}
	}
	_, err := tx.Exec(ctx, `
		UPDATE trip_items
		SET day_id = $2,
		    checkout_day_id = $3,
		    estimated_spend_amount = $4,
		    estimated_spend_currency = $5,
		    stay_spend_mode = $6,
		    stay_nightly_amounts = $7::jsonb,
		    version = version + 1,
		    updated_at = $8
		WHERE id = $1
	`, it.ID(), it.DayID(), it.CheckoutDayID(), spendAmt, spendCur, stayMode, string(nightlyJSON), it.UpdatedAt())
	if err != nil {
		return fmt.Errorf("persist adjusted item %s: %w", it.ID(), err)
	}
	return nil
}

func markMediaAttachedTx(ctx context.Context, tx pgx.Tx, tripID uuid.UUID, ids []uuid.UUID) error {
	if len(ids) == 0 {
		return nil
	}
	_, err := tx.Exec(ctx, `
		UPDATE media_assets
		SET status = 'attached'
		WHERE trip_id = $1 AND id = ANY($2::uuid[]) AND status = 'pending'
	`, tripID, uuidStrings(ids))
	if err != nil {
		return fmt.Errorf("mark media attached in tx: %w", err)
	}
	return nil
}

func dayIDsOf(days []*domain.TripDay) []uuid.UUID {
	out := make([]uuid.UUID, len(days))
	for i, d := range days {
		out[i] = d.ID()
	}
	return out
}

func marshalNullableJSON(v any) (*string, error) {
	if v == nil {
		return nil, nil
	}
	switch x := v.(type) {
	case *domain.ConfirmedLocation:
		if x == nil {
			return nil, nil
		}
	}
	b, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	s := string(b)
	return &s, nil
}
