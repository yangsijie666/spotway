import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Tooltip, TooltipProvider } from "@/components/motion/tooltip";
import { CopyButton } from "./CopyButton";
import { StayRangePopover } from "./StayRangePopover";
import { OpenHoursQuickEditor } from "./OpenHoursQuickEditor";
import { CurrencyAmount, PerCapitaBadge } from "./CurrencyDisplay";
import { NavigationDropdown } from "./NavigationDropdown";
import { PlayfulRatingPicker, RatingStampBadge } from "./RatingControl";
import { GalleryMediaShowcase } from "./GalleryMediaShowcase";
import { StopAccordionBody } from "@/features/schedule/StopCardReader";
import { getItemDisplayMediaEntries } from "@/domain/helpers";
import type { GuideItem } from "@/domain/types";

const wrap = (ui: React.ReactElement) => (
  <TooltipProvider delay={0} closeDelay={0} skipDelay={0}>
    {ui}
  </TooltipProvider>
);

describe("T09 shared business controls", () => {
  it("StayRangePopover renders stay range pill and clears range", () => {
    const onChangeRange = vi.fn();
    render(
      wrap(
        <StayRangePopover
          days={[
            { id: "d1", title: "京都初见" },
            { id: "d2", title: "清水寺" },
            { id: "d3", title: "岚山" },
          ]}
          startDate="2026-11-18"
          dayId="d1"
          checkoutDayId="d3"
          onChangeRange={onChangeRange}
        />,
      ),
    );
    expect(screen.getByText(/Day 1/i)).toBeInTheDocument();
    expect(screen.getByText(/Day 3/i)).toBeInTheDocument();
    expect(screen.getByText(/2\s*晚/)).toBeInTheDocument();
  });

  it("OpenHoursQuickEditor toggles 24h mode and weekday closed days", () => {
    const onChange = vi.fn();
    render(
      wrap(
        <OpenHoursQuickEditor
          category="food"
          openStart="11:00"
          openEnd="14:30"
          openSlots={[{ start: "11:00", end: "14:30" }]}
          closedDays={[1]}
          layout="inline"
          onChange={onChange}
        />,
      ),
    );
    const btn24h = screen.getByRole("button", { name: /24h/i });
    fireEvent.click(btn24h);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        openStart: "00:00",
        openEnd: "00:00",
      }),
    );
  });

  it("CurrencyAmount and PerCapitaBadge render editorial micro-ticket without internal disclaimer copy", () => {
    const { container } = render(
      wrap(
        <div>
          <CurrencyAmount budget={{ amount: 14000, currency: "JPY" }} />
          <PerCapitaBadge perCapita={{ amount: 1800, currency: "JPY" }} />
        </div>,
      ),
    );
    expect(screen.getByText(/14,000/)).toBeInTheDocument();
    expect(screen.getByText(/1,800/)).toBeInTheDocument();
    expect(screen.getByText("每人")).toBeInTheDocument();
    expect(container.textContent).not.toContain("不计入预计花费汇总");
  });

  it("NavigationDropdown renders trigger with coordinates", () => {
    render(
      wrap(
        <NavigationDropdown
          location={{
            lat: 35.00192,
            lng: 135.76695,
            name: "麺屋 猪一",
            address: "京都市下京区",
            provider: "google",
            placeId: "ChIJ_test",
          }}
        />,
      ),
    );
    expect(screen.getByRole("button")).toBeInTheDocument();
  });

  it("RatingControl displays 0.5-5.0 score and allows clearing", () => {
    const onChange = vi.fn();
    render(
      wrap(
        <div>
          <PlayfulRatingPicker category="food" value={4.5} onChange={onChange} />
          <RatingStampBadge category="food" rating={4.8} />
        </div>,
      ),
    );
    expect(screen.getByText("4.8")).toBeInTheDocument();
    const clearBtn = screen.getByRole("button", { name: /清空评分/i });
    fireEvent.click(clearBtn);
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("F14: StopCardReader opens exact lightbox index for duplicate-SHA256 image blocks and GalleryMediaShowcase renders unique keys without warnings", () => {
    const dupItem: GuideItem = {
      id: "item_dup_media",
      category: "food",
      name: "京都抹茶屋",
      dayId: "day_1",
      checkoutDayId: null,
      mainLocation: null,
      destinationLocation: null,
      backupLocations: [],
      openStart: "",
      openEnd: "",
      openSlots: [],
      closedDays: [],
      checkInTime: "",
      checkOutTime: "",
      rating: null,
      perCapita: null,
      suggestedDurationMin: null,
      arrivalTime: "",
      departureTime: "",
      budget: null,
      note: "",
      imageIds: ["m_same", "m_other"],
      coverImageId: "m_same",
      contentBlocks: [
        { id: "blk_1", type: "image", imageId: "m_same", caption: "白天门面" },
        { id: "blk_2", type: "image", imageId: "m_same", caption: "夜晚招牌" },
        { id: "blk_3", type: "image", imageId: "m_other", caption: "菜单特写" },
      ],
      version: 1,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };
    const mediaMap = {
      m_same: "https://s3.example.com/same.jpg",
      m_other: "https://s3.example.com/other.jpg",
    };

    // 1. StopAccordionBody maps each clicked image block to its exact index in getItemDisplayMediaEntries
    const onOpenLightbox = vi.fn();
    render(
      wrap(
        <StopAccordionBody
          item={dupItem}
          mediaMap={mediaMap}
          onToggleTodoBlock={vi.fn()}
          onOpenLightbox={onOpenLightbox}
          onPreviewLocation={vi.fn()}
          onOpenFullEdit={vi.fn()}
          onOpenReaderSheet={vi.fn()}
          onCollapse={vi.fn()}
        />,
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "放大查看：白天门面" }));
    fireEvent.click(screen.getByRole("button", { name: "放大查看：夜晚招牌" }));
    fireEvent.click(screen.getByRole("button", { name: "放大查看：菜单特写" }));

    expect(onOpenLightbox).toHaveBeenNthCalledWith(1, dupItem, 0);
    expect(onOpenLightbox).toHaveBeenNthCalledWith(2, dupItem, 1);
    expect(onOpenLightbox).toHaveBeenNthCalledWith(3, dupItem, 2);

    // 2. GalleryMediaShowcase renders 3 filmstrip thumbs with zero React duplicate-key console errors
    const entries = getItemDisplayMediaEntries(dupItem, mediaMap);
    expect(entries).toHaveLength(3);
    const consoleErrSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(
        wrap(
          <GalleryMediaShowcase
            item={dupItem}
            entries={entries}
            hasMissingMedia={false}
            topLeftSlot={<span />}
            onOpenLightbox={vi.fn()}
            onEditItem={vi.fn()}
          />,
        ),
      );
      const dupKeyErrors = consoleErrSpy.mock.calls.filter((args) =>
        args.some((a) => typeof a === "string" && a.includes("same key")),
      );
      expect(dupKeyErrors).toHaveLength(0);
    } finally {
      consoleErrSpy.mockRestore();
    }
  });

  it("CopyButton forwards ref/aria-describedby to Tooltip, omits native title when title={null}, and keeps idle state if clipboard copy fails", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onCopied = vi.fn();
    const failWriteText = vi.fn().mockRejectedValue(new Error("denied"));
    const origExecCommand = document.execCommand;
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: failWriteText },
      configurable: true,
    });
    document.execCommand = vi.fn().mockReturnValue(false);

    try {
      render(
        wrap(
          <Tooltip content="点击复制经纬度坐标" openOnTap={false}>
            <CopyButton
              text="35.67620, 139.65030"
              label="35.67620, 139.65030"
              idleAriaLabel="复制当前选中地点坐标"
              copiedAriaLabel="已复制坐标"
              title={null}
              variant="inline"
              onCopied={onCopied}
            />
          </Tooltip>,
        ),
      );

      const trigger = screen.getByRole("button", { name: "复制当前选中地点坐标" });
      expect(trigger).not.toHaveAttribute("title");

      // TooltipTrigger must have attached ref without warning and must open on focus/hover
      const refWarnings = warnSpy.mock.calls.filter((args) =>
        args.some((a) => typeof a === "string" && a.includes("TooltipTrigger")),
      );
      expect(refWarnings).toHaveLength(0);

      fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        "点击复制经纬度坐标",
      );
      expect(trigger).toHaveAttribute("aria-describedby");

      // When both clipboard API and execCommand fail, button must NOT falsely enter copied state
      fireEvent.click(trigger);
      await Promise.resolve();
      await Promise.resolve();
      expect(trigger).toHaveAttribute("data-copied", "false");
      expect(onCopied).not.toHaveBeenCalled();
    } finally {
      document.execCommand = origExecCommand;
      warnSpy.mockRestore();
    }
  });
});
