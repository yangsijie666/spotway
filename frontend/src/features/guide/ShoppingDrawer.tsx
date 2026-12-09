"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  BedDouble,
  Calendar,
  CalendarOff,
  CalendarPlus,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  GripVertical,
  ImageOff,
  Info,
  Landmark,
  Lightbulb,
  List,
  LogIn,
  LogOut,
  MapPin,
  Plus,
  Sparkles,
  Star,
  Store,
  Tag,
  Trash2,
  Users,
  Utensils,
  X,
} from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu';
import { Tooltip } from '@/components/motion/tooltip';
import { BeIconButton } from '@/components/ui/BeIconButton';
import { BePopover } from '@/components/ui/BePopover';
import { cycleTab } from '@/lib/focusable';
import {
  EDITOR_BG_COLORS,
  EDITOR_TEXT_COLORS,
  blockHtmlOrEscapedText,
} from '@/lib/richText';
import {
  buildTimePickerTimezoneHint,
  computeCrossTzElapsed,
  getTransportTimezoneSummary,
  resolveLocationTimezone,
  resolveTimezoneFromCoords,
} from '@/lib/timezone';
import type {
  BackupLocation,
  CalloutIconId,
  ConfirmedLocation,
  CurrencyCode,
  Day,
  DocBlock,
  GuideCategory,
  GuideItem,
  HeadingLevel,
  MainLocation,
  PickedCoords,
  StayBudgetMode,
  TextualDocBlock,
  TimeSlot,
} from '../../domain/types';
import {
  CURRENCIES,
  checkClosedOnScheduledDay,
  checkOutsideBusinessHours,
  checkStayTimeAdvisory,
  computeLinkedTimes,
  computeNightlyBudgetTotal,
  deriveItemContentFromBlocks,
  formatClosedDaysShort,
  formatCurrencyAmountNumber,
  formatDayDate,
  formatLocationOpenSummary,
  formatOpenHoursSummary,
  formatStayReceptionLabel,
  getCategoryMeta,
  getDayOfWeekForDayIndex,
  getNormalizedOpenSlots,
  getStaySpanInfo,
  getTransportSpanInfo,
  hasAnyOpenHours,
  hydrateDocBlocks,
  normalizeClosedDays,
  normalizeRating,
  prefersReducedMotion,
  resolveItemCoverImageId,
  resolveStayNightlyAmounts,
  roundMoneyForCurrency,
  splitAmountEvenly,
  supportsBackupLocations,
  supportsPerCapita,
  supportsRating,
  syncOpenHoursFields,
  timeToMin,
  uid,
} from '../../domain/helpers';
import { compressImageToBlob } from '@/lib/imageUpload';
import { spotwayApi } from '@/lib/api';
import { MinuteTimePickerPopup } from '../../components/MinuteTimePickerPopup';
import { DurationPickerPopup } from '../../components/DurationPickerPopup';
import { LocationTooltipContent } from '../../components/LocationTooltipContent';
import { OpenHoursQuickEditor } from '../../components/OpenHoursQuickEditor';
import { OpenHoursCompactDisplay } from '../../components/OpenHoursCompactDisplay';
import { PlayfulRatingPicker, RatingStampBadge } from '../../components/RatingControl';
import { StayRangePopover } from '../../components/StayRangePopover';
import { FieldSignalBeacon } from '../../components/FieldSignalBeacon';
import { CurrencyIcon, PerCapitaBadge } from '../../components/CurrencyDisplay';
import { DaySelectMenu } from '../../components/DaySelectMenu';
import { CategoryPill } from '../../components/CategoryBadge';
import {
  CATEGORY_STICKER_LIST,
  CategoryStickerGlyph,
} from '../../components/MagneticStickerAddButton';
import type { ConfirmRequest } from '../shell/ConfirmDialog';
import {
  RichEditableBlock,
  RichTextBubbleToolbar,
  focusEditableElement,
  isCaretAtEnd,
  isCaretAtStart,
  splitEditableAtCaret,
  type TurnIntoTarget,
} from './RichEditableBlock';
import { NotionTableBlock, createDefaultTableBlock } from './NotionTableBlock';

interface Props {
  isOpen: boolean;
  hasSubModalOpen: boolean;
  editingItem: GuideItem | null;
  syncSeq?: number;
  getLatestItem?: (id: string) => GuideItem | null;
  defaultDayId?: string | null;
  defaultCategory?: GuideCategory;
  defaultCurrency: CurrencyCode;
  days: Day[];
  startDate: string;
  mediaMap: Record<string, string>;
  onRegisterMedia: (id: string, dataUrl: string) => void;
  onRequestMapPick: (opts: {
    title: string;
    initialQuery?: string;
    initialLoc?: PickedCoords | null;
    confirmLabel?: string;
    gateBannerText?: string;
    onPicked: (loc: PickedCoords) => void;
  }) => void;
  onRequestConfirm?: (req: ConfirmRequest) => void;
  onNotify?: (message: string) => void;
  onDelete?: (item: GuideItem) => void;
  onClose: () => void;
  onSave: (
    itemData: Omit<GuideItem, 'id' | 'createdAt' | 'updatedAt'>,
    existingId?: string,
    options?: { silent?: boolean; recordUndo?: boolean },
  ) => GuideItem | Promise<GuideItem | null> | null;
}

interface DraftState {
  category: GuideCategory;
  name: string;
  dayId: string | null;
  checkoutDayId: string | null;
  coordsLocation: PickedCoords | null;
  destLocation: PickedCoords | null;
  backupLocations: BackupLocation[];
  openStart: string;
  openEnd: string;
  openSlots: TimeSlot[];
  closedDays: number[];
  checkInTime: string;
  checkOutTime: string;
  rating: number | null;
  perCapitaAmount: string;
  perCapitaCurrency: CurrencyCode;
  suggestedDurationMin: number | null;
  arrivalTime: string;
  departureTime: string;
  budgetAmount: string;
  budgetCurrency: CurrencyCode;
  stayBudgetMode: StayBudgetMode;
  stayNightlyAmounts: string[];
  blocks: DocBlock[];
  coverImageId: string | null;
  coverHidden: boolean;
}

type SlashCmdId =
  | 'paragraph'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'h5'
  | 'h6'
  | 'bullet'
  | 'numbered'
  | 'todo'
  | 'quote'
  | 'callout'
  | 'table'
  | 'divider'
  | 'image';

interface SlashCommandItem {
  id: SlashCmdId;
  group: '基础模块' | '多级标题' | '列表与结构' | '表格与媒体';
  badge: string;
  label: string;
  desc: string;
  keywords: string;
}

const SLASH_COMMANDS: SlashCommandItem[] = [
  { id: 'paragraph', group: '基础模块', badge: 'T', label: '正文', desc: '普通说明文字，支持加粗与改色', keywords: 'text p zhengwen 正文 段落' },
  { id: 'todo', group: '基础模块', badge: '☑', label: '待办清单', desc: '可勾选的采买项', keywords: 'todo check daiban 待办 清单' },
  { id: 'bullet', group: '基础模块', badge: '•', label: '无序列表', desc: '要点与逛店备忘', keywords: 'bullet ul list liebiao 列表 无序' },
  { id: 'numbered', group: '基础模块', badge: '1.', label: '有序列表', desc: '按步骤或优先级编号', keywords: 'number ol order youxu 有序 编号' },
  { id: 'h1', group: '多级标题', badge: 'H1', label: '一级标题', desc: '文档大章节主标题', keywords: 'h1 heading1 # 一级 标题 1' },
  { id: 'h2', group: '多级标题', badge: 'H2', label: '二级标题', desc: '常规分节标题', keywords: 'h2 heading2 ## 二级 标题 2' },
  { id: 'h3', group: '多级标题', badge: 'H3', label: '三级标题', desc: '子模块小标题', keywords: 'h3 heading3 ### 三级 标题 3' },
  { id: 'h4', group: '多级标题', badge: 'H4', label: '四级标题', desc: '细分组标题', keywords: 'h4 heading4 #### 四级 标题 4' },
  { id: 'h5', group: '多级标题', badge: 'H5', label: '五级标题', desc: '紧凑条目小标', keywords: 'h5 heading5 ##### 五级 标题 5' },
  { id: 'h6', group: '多级标题', badge: 'H6', label: '六级标题', desc: '极简注释眉标', keywords: 'h6 heading6 ###### 六级 标题 6' },
  { id: 'quote', group: '列表与结构', badge: '❝', label: '引用', desc: '摘录攻略、评价或门店提示', keywords: 'quote blockquote yinyong 引用' },
  { id: 'callout', group: '列表与结构', badge: '✦', label: '提示框', desc: '醒目底纹贴士（退税、排队等）', keywords: 'callout tip tieshi 提示 贴士 重点' },
  { id: 'divider', group: '列表与结构', badge: '—', label: '分割线', desc: '视觉分隔不同章节', keywords: 'divider hr line fengexian 分割线 ---' },
  { id: 'table', group: '表格与媒体', badge: '田', label: '表格', desc: '比价、尺码对照或清单矩阵', keywords: 'table grid biaoge 表格 比价' },
  { id: 'image', group: '表格与媒体', badge: '图', label: '插入图片', desc: '上传图片（可独立设为封面）', keywords: 'image photo img tupian 图片 照片' },
];

const CALLOUT_ICONS: Array<{ id: CalloutIconId; label: string }> = [
  { id: 'lightbulb', label: '贴士' },
  { id: 'info', label: '说明' },
  { id: 'alert', label: '注意' },
  { id: 'sparkles', label: '亮点' },
  { id: 'pin', label: '位置' },
  { id: 'tag', label: '优惠' },
];

const BLOCK_TURN_QUICK: Array<{
  key: string;
  label: string;
  target: TurnIntoTarget;
}> = [
  { key: 'p', label: '正文', target: { type: 'paragraph' } },
  { key: 'h1', label: 'H1', target: { type: 'heading', level: 1 } },
  { key: 'h2', label: 'H2', target: { type: 'heading', level: 2 } },
  { key: 'h3', label: 'H3', target: { type: 'heading', level: 3 } },
  { key: 'h4', label: 'H4', target: { type: 'heading', level: 4 } },
  { key: 'h5', label: 'H5', target: { type: 'heading', level: 5 } },
  { key: 'h6', label: 'H6', target: { type: 'heading', level: 6 } },
  { key: 'bullet', label: '列表', target: { type: 'bullet' } },
  { key: 'numbered', label: '编号', target: { type: 'numbered' } },
  { key: 'todo', label: '待办', target: { type: 'todo' } },
  { key: 'quote', label: '引用', target: { type: 'quote' } },
  { key: 'callout', label: '贴士', target: { type: 'callout' } },
];

function isTextualBlock(block: DocBlock): block is TextualDocBlock {
  return block.type !== 'image' && block.type !== 'divider' && block.type !== 'table';
}

function renderCalloutGlyph(icon?: CalloutIconId) {
  switch (icon) {
    case 'info':
      return <Info className="size-4" strokeWidth={1.75} aria-hidden="true" />;
    case 'alert':
      return <AlertTriangle className="size-4" strokeWidth={1.75} aria-hidden="true" />;
    case 'sparkles':
      return <Sparkles className="size-4" strokeWidth={1.75} aria-hidden="true" />;
    case 'pin':
      return <MapPin className="size-4" strokeWidth={1.75} aria-hidden="true" />;
    case 'tag':
      return <Tag className="size-4" strokeWidth={1.75} aria-hidden="true" />;
    default:
      return <Lightbulb className="size-4" strokeWidth={1.75} aria-hidden="true" />;
  }
}

function createBlockFromCmd(cmdId: SlashCmdId, id: string, text = '', html?: string): DocBlock {
  switch (cmdId) {
    case 'h1':
      return { id, type: 'heading', level: 1, text, html };
    case 'h2':
      return { id, type: 'heading', level: 2, text, html };
    case 'h3':
      return { id, type: 'heading', level: 3, text, html };
    case 'h4':
      return { id, type: 'heading', level: 4, text, html };
    case 'h5':
      return { id, type: 'heading', level: 5, text, html };
    case 'h6':
      return { id, type: 'heading', level: 6, text, html };
    case 'bullet':
      return { id, type: 'bullet', text, html };
    case 'numbered':
      return { id, type: 'numbered', text, html };
    case 'todo':
      return { id, type: 'todo', text, html, checked: false };
    case 'quote':
      return { id, type: 'quote', text, html };
    case 'callout':
      return { id, type: 'callout', icon: 'lightbulb', text, html };
    case 'divider':
      return { id, type: 'divider' };
    case 'table':
      return { ...createDefaultTableBlock(3, 3), id };
    default:
      return { id, type: 'paragraph', text, html };
  }
}

function getHeadingPlaceholder(level: HeadingLevel): string {
  const labels: Record<HeadingLevel, string> = {
    1: '一级标题',
    2: '二级标题',
    3: '三级标题',
    4: '四级标题',
    5: '五级标题',
    6: '六级标题',
  };
  return labels[level];
}

function parseBudgetDraftNum(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '.') return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

function resizeNightlyDraftStrings(prev: ReadonlyArray<string>, targetLen: number): string[] {
  const n = Math.max(1, targetLen);
  let lastNonEmpty = '';
  for (let i = prev.length - 1; i >= 0; i--) {
    if (prev[i]?.trim()) {
      lastNonEmpty = prev[i].trim();
      break;
    }
  }
  return Array.from({ length: n }, (_, idx) => {
    if (idx < prev.length) return prev[idx] ?? '';
    return lastNonEmpty;
  });
}

function serializeDraftForDirtyCheck(d: DraftState): string {
  return JSON.stringify({
    category: d.category,
    name: d.name,
    dayId: d.dayId,
    checkoutDayId: d.checkoutDayId,
    coordsLocation: d.coordsLocation,
    destLocation: d.destLocation,
    backupLocations: d.backupLocations.map(({ id: _id, ...rest }) => rest),
    openStart: d.openStart,
    openEnd: d.openEnd,
    openSlots: d.openSlots,
    closedDays: normalizeClosedDays(d.closedDays),
    checkInTime: d.checkInTime,
    checkOutTime: d.checkOutTime,
    rating: normalizeRating(d.rating),
    perCapitaAmount: d.perCapitaAmount,
    perCapitaCurrency: d.perCapitaCurrency,
    suggestedDurationMin: d.suggestedDurationMin,
    arrivalTime: d.arrivalTime,
    departureTime: d.departureTime,
    budgetAmount: d.budgetAmount,
    budgetCurrency: d.budgetCurrency,
    stayBudgetMode: d.stayBudgetMode,
    stayNightlyAmounts: d.stayNightlyAmounts,
    coverImageId: d.coverImageId,
    coverHidden: d.coverHidden,
    blocks: d.blocks.map(({ id: _id, ...rest }) => rest),
  });
}

function buildInitialDraft(
  item: GuideItem | null,
  defaultCurrency: CurrencyCode,
  defaultDayId: string | null = null,
  defaultCategory: GuideCategory = 'shopping',
  days: ReadonlyArray<Pick<Day, 'id'>> = [],
): DraftState {
  if (!item) {
    const isStayCreate = defaultCategory === 'stay';
    return {
      category: defaultCategory,
      name: '',
      dayId: defaultDayId,
      checkoutDayId: isStayCreate ? defaultDayId : null,
      coordsLocation: null,
      destLocation: null,
      backupLocations: [],
      openStart: isStayCreate ? '00:00' : '',
      openEnd: isStayCreate ? '00:00' : '',
      openSlots: isStayCreate ? [{ start: '00:00', end: '00:00' }] : [],
      closedDays: [],
      checkInTime: '',
      checkOutTime: '',
      rating: null,
      perCapitaAmount: '',
      perCapitaCurrency: defaultCurrency,
      suggestedDurationMin: null,
      arrivalTime: '',
      departureTime: '',
      budgetAmount: '',
      budgetCurrency: defaultCurrency,
      stayBudgetMode: 'total',
      stayNightlyAmounts: [''],
      blocks: [{ id: uid('blk'), type: 'paragraph', text: '' }],
      coverImageId: null,
      coverHidden: false,
    };
  }
  const blocks = hydrateDocBlocks(item);
  const resolvedCoverId = resolveItemCoverImageId(item);
  const isStayItem = item.category === 'stay';
  const initOpenSlots =
    isStayItem && !hasAnyOpenHours(item)
      ? [{ start: '00:00', end: '00:00' }]
      : getNormalizedOpenSlots(item);
  const initStaySpan = isStayItem ? getStaySpanInfo(item, days) : null;
  const initNights = initStaySpan?.nights ?? 0;
  const initStayMode: StayBudgetMode =
    isStayItem && item.budget?.stayMode === 'nightly' ? 'nightly' : 'total';
  const initNightlyStrs = isStayItem
    ? resolveStayNightlyAmounts(item.budget, Math.max(1, initNights)).map((v) =>
        v !== null ? String(v) : '',
      )
    : [''];

  return {
    category: item.category,
    name: item.name,
    dayId: item.dayId,
    checkoutDayId: isStayItem
      ? item.checkoutDayId ?? item.dayId ?? null
      : item.category === 'transport'
        ? item.checkoutDayId ?? null
        : null,
    coordsLocation:
      item.mainLocation?.mode === 'coords'
        ? {
            name: item.mainLocation.name,
            address: item.mainLocation.address,
            lat: item.mainLocation.lat,
            lng: item.mainLocation.lng,
            provider: item.mainLocation.provider,
            placeId: item.mainLocation.placeId,
            timezone:
              item.mainLocation.timezone ||
              resolveTimezoneFromCoords(item.mainLocation.lat, item.mainLocation.lng),
          }
        : null,
    destLocation:
      item.destinationLocation?.mode === 'coords'
        ? {
            name: item.destinationLocation.name,
            address: item.destinationLocation.address,
            lat: item.destinationLocation.lat,
            lng: item.destinationLocation.lng,
            provider: item.destinationLocation.provider,
            placeId: item.destinationLocation.placeId,
            timezone:
              item.destinationLocation.timezone ||
              resolveTimezoneFromCoords(item.destinationLocation.lat, item.destinationLocation.lng),
          }
        : null,
    backupLocations: supportsBackupLocations(item.category) && item.backupLocations
      ? item.backupLocations.map((b) => ({
          ...b,
          openSlots: getNormalizedOpenSlots(b),
        }))
      : [],
    openStart:
      isStayItem && !item.openStart && !item.openEnd ? '00:00' : item.openStart || '',
    openEnd:
      isStayItem && !item.openStart && !item.openEnd ? '00:00' : item.openEnd || '',
    openSlots: initOpenSlots,
    closedDays: isStayItem ? [] : normalizeClosedDays(item.closedDays),
    checkInTime: isStayItem ? item.checkInTime || '' : '',
    checkOutTime: isStayItem ? item.checkOutTime || '' : '',
    rating: supportsRating(item.category) ? normalizeRating(item.rating) : null,
    perCapitaAmount:
      supportsPerCapita(item.category) && item.perCapita && item.perCapita.amount !== null
        ? String(item.perCapita.amount)
        : '',
    perCapitaCurrency:
      item.perCapita?.currency || item.budget?.currency || defaultCurrency,
    suggestedDurationMin: isStayItem ? null : item.suggestedDurationMin ?? null,
    arrivalTime: item.arrivalTime || '',
    departureTime: item.departureTime || '',
    budgetAmount:
      item.budget && item.budget.amount !== null ? String(item.budget.amount) : '',
    budgetCurrency: item.budget?.currency || defaultCurrency,
    stayBudgetMode: initStayMode,
    stayNightlyAmounts: initNightlyStrs,
    blocks,
    coverImageId: resolvedCoverId,
    coverHidden: resolvedCoverId === null,
  };
}

/** Auto-resizing borderless Notion-style textarea for text blocks & title */
const AutoGrowBlockInput: React.FC<{
  id?: string;
  value: string;
  placeholder: string;
  className: string;
  ariaLabel: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
  dataInvalid?: boolean;
  inputRef?: (el: HTMLTextAreaElement | null) => void;
  onChange: (val: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onFocus?: () => void;
}> = ({
  id,
  value,
  placeholder,
  className,
  ariaLabel,
  ariaInvalid,
  ariaDescribedBy,
  dataInvalid,
  inputRef,
  onChange,
  onKeyDown,
  onFocus,
}) => {
  const localRef = useRef<HTMLTextAreaElement | null>(null);

  const resize = () => {
    const el = localRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };

  useLayoutEffect(() => {
    resize();
  }, [value, className]);

  useEffect(() => {
    const el = localRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => resize());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <textarea
      id={id}
      ref={(el) => {
        localRef.current = el;
        inputRef?.(el);
      }}
      rows={1}
      value={value}
      placeholder={placeholder}
      className={className}
      aria-label={ariaLabel}
      aria-invalid={ariaInvalid ? 'true' : undefined}
      aria-describedby={ariaDescribedBy}
      data-invalid={dataInvalid ? 'true' : undefined}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
    />
  );
};

export const ShoppingDrawer: React.FC<Props> = ({
  isOpen,
  hasSubModalOpen,
  editingItem,
  syncSeq = 0,
  getLatestItem,
  defaultDayId = null,
  defaultCategory = 'shopping',
  defaultCurrency,
  days,
  startDate,
  mediaMap,
  onRegisterMedia,
  onRequestMapPick,
  onRequestConfirm,
  onNotify,
  onDelete,
  onClose,
  onSave,
}) => {
  const [draft, setDraft] = useState<DraftState>(() =>
    buildInitialDraft(editingItem, defaultCurrency, defaultDayId, defaultCategory, days),
  );
  const [endTimeOpenSeq, setEndTimeOpenSeq] = useState(0);
  const [nameErr, setNameErr] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [failedImgIds, setFailedImgIds] = useState<Record<string, true>>({});
  const [fallbackImgIds, setFallbackImgIds] = useState<Record<string, true>>({});
  const [hasPersisted, setHasPersisted] = useState<boolean>(Boolean(editingItem?.id));

  // Notion Slash / Gutter Menu, Block Action Menu, Drag Reorder & Marquee Multi-Select state
  const [slashMenu, setSlashMenu] = useState<{
    blockId: string;
    mode: 'replace' | 'insertAfter';
    query: string;
    activeIndex: number;
    placement: 'bottom' | 'top';
  } | null>(null);
  const [blockMenu, setBlockMenu] = useState<{
    blockId: string;
    placement: 'bottom' | 'top';
  } | null>(null);
  const [selectedBlockIds, setSelectedBlockIds] = useState<string[]>([]);
  const [blockDrag, setBlockDrag] = useState<{
    draggingIds: string[];
    label: string;
    dropIndex: number;
    clientX: number;
    clientY: number;
  } | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [propsCollapsed, setPropsCollapsed] = useState(false);
  const [expandedBackupId, setExpandedBackupId] = useState<string | null>(null);
  const [docScrollPct, setDocScrollPct] = useState(0);
  const [showDocBackTop, setShowDocBackTop] = useState(false);
  const [activeDocHeadingId, setActiveDocHeadingId] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<{ state: 'idle' | 'saved'; seq: number }>({
    state: 'idle',
    seq: 0,
  });
  const [savingInFlight, setSavingInFlight] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [catPickerOpen, setCatPickerOpen] = useState(false);
  const inFlightSaveCountRef = useRef(0);
  const [quietSavedVisible, setQuietSavedVisible] = useState(false);
  const docTocLockUntilRef = useRef(0);

  const initialSnapshotRef = useRef<string>('');
  const persistedIdRef = useRef<string | undefined>(editingItem?.id);
  const persistedItemRef = useRef<GuideItem | null>(editingItem);
  const createPromiseRef = useRef<Promise<GuideItem | null> | null>(null);
  const latestDraftRef = useRef<DraftState>(draft);
  latestDraftRef.current = draft;
  const sessionUndoRecordedRef = useRef<boolean>(false);
  const blurAutoSaveTimerRef = useRef<number | null>(null);
  const savedFadeTimerRef = useRef<number | null>(null);
  const dragDepthRef = useRef(0);
  const uploadIntentRef = useRef<'append' | 'replaceCover'>('append');
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const nextFocusTimerRef = useRef<number | null>(null);
  const blocksRef = useRef<DocBlock[]>(draft.blocks);
  blocksRef.current = draft.blocks;
  const selectedBlockIdsRef = useRef<string[]>(selectedBlockIds);
  selectedBlockIdsRef.current = selectedBlockIds;
  const selectionAnchorRef = useRef<string | null>(null);
  const suppressTailClickRef = useRef(false);
  const cancelActiveBlockDragRef = useRef<(() => void) | null>(null);
  const blockMenuRef = useRef<HTMLDivElement | null>(null);
  const editorRegionRef = useRef<HTMLDivElement | null>(null);

  const modalShellRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const insertAfterBlockRef = useRef<string | null>(null);
  const titleInputRef = useRef<HTMLTextAreaElement | null>(null);
  const timeRowRef = useRef<HTMLDivElement | null>(null);
  const blockRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const blockRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const slashMenuRef = useRef<HTMLDivElement | null>(null);

  const filteredSlashCommands = useMemo(() => {
    const q = slashMenu?.query.trim().toLowerCase() ?? '';
    if (!q) return SLASH_COMMANDS;
    return SLASH_COMMANDS.filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(q) ||
        cmd.badge.toLowerCase().includes(q) ||
        cmd.desc.toLowerCase().includes(q) ||
        cmd.keywords.toLowerCase().includes(q),
    );
  }, [slashMenu?.query]);
  const filteredSlashRef = useRef<SlashCommandItem[]>(filteredSlashCommands);
  filteredSlashRef.current = filteredSlashCommands;

  const isDirty = useMemo(() => {
    if (!isOpen || !initialSnapshotRef.current) return false;
    return serializeDraftForDirtyCheck(draft) !== initialSnapshotRef.current;
  }, [isOpen, draft, saveFeedback.seq]);

  const clearPendingBlurAutoSave = () => {
    if (blurAutoSaveTimerRef.current !== null) {
      window.clearTimeout(blurAutoSaveTimerRef.current);
      blurAutoSaveTimerRef.current = null;
    }
  };

  const clearSavedFadeTimer = () => {
    if (savedFadeTimerRef.current !== null) {
      window.clearTimeout(savedFadeTimerRef.current);
      savedFadeTimerRef.current = null;
    }
  };

  const flashQuietSaved = () => {
    clearSavedFadeTimer();
    setQuietSavedVisible(true);
    savedFadeTimerRef.current = window.setTimeout(() => {
      savedFadeTimerRef.current = null;
      setQuietSavedVisible(false);
    }, 1800);
  };

  useEffect(() => {
    if (isDirty && quietSavedVisible) {
      clearSavedFadeTimer();
      setQuietSavedVisible(false);
    }
  }, [isDirty, quietSavedVisible]);

  const handleSafeCloseRef = useRef<() => void>(() => onClose());

  const handleSafeClose = () => {
    handleSafeCloseRef.current();
  };

  const lastHandledSyncSeqRef = useRef<number>(syncSeq);

  // External refresh (e.g. 30002 version-conflict reload or trip shrink) reloads the open drawer draft
  useEffect(() => {
    if (!isOpen) {
      lastHandledSyncSeqRef.current = syncSeq;
      return;
    }
    if (syncSeq === lastHandledSyncSeqRef.current) return;
    lastHandledSyncSeqRef.current = syncSeq;

    const targetId = editingItem?.id ?? persistedIdRef.current;
    if (!targetId) return;
    const latestServerItem =
      (editingItem && editingItem.id === targetId ? editingItem : null) ??
      getLatestItem?.(targetId) ??
      null;
    if (!latestServerItem) {
      clearPendingBlurAutoSave();
      onClose();
      return;
    }
    const next = buildInitialDraft(
      latestServerItem,
      defaultCurrency,
      defaultDayId,
      defaultCategory,
      days,
    );
    initialSnapshotRef.current = serializeDraftForDirtyCheck(next);
    persistedIdRef.current = latestServerItem.id;
    persistedItemRef.current = latestServerItem;
    setHasPersisted(true);
    clearPendingBlurAutoSave();
    clearSavedFadeTimer();
    setDraft(next);
    setSaveError(false);
    setSaveFeedback({ state: 'idle', seq: 0 });
    setQuietSavedVisible(false);
    setNameErr(false);
  }, [syncSeq, isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Initialize state + lock body scroll + manage focus entry/restoration
  useEffect(() => {
    if (!isOpen) return undefined;

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const next = buildInitialDraft(editingItem, defaultCurrency, defaultDayId, defaultCategory, days);
    initialSnapshotRef.current = serializeDraftForDirtyCheck(next);
    persistedIdRef.current = editingItem?.id;
    persistedItemRef.current = editingItem;
    createPromiseRef.current = null;
    setHasPersisted(Boolean(editingItem?.id));
    sessionUndoRecordedRef.current = false;
    clearPendingBlurAutoSave();
    clearSavedFadeTimer();
    dragDepthRef.current = 0;
    uploadIntentRef.current = 'append';

    setDraft(next);
    setSaveFeedback({ state: 'idle', seq: 0 });
    inFlightSaveCountRef.current = 0;
    setSavingInFlight(false);
    setSaveError(false);
    setCatPickerOpen(false);
    setQuietSavedVisible(false);
    setNameErr(false);
    setUploadError('');
    setUploading(false);
    setIsDragging(false);
    setSlashMenu(null);
    setBlockMenu(null);
    setSelectedBlockIds([]);
    setBlockDrag(null);
    setMarqueeBox(null);
    selectionAnchorRef.current = null;
    setFailedImgIds({});
    setFallbackImgIds({});
    setFocusedBlockId(next.blocks[0]?.id || null);
    setPropsCollapsed(false);
    setExpandedBackupId(null);
    setDocScrollPct(0);
    setShowDocBackTop(false);
    setActiveDocHeadingId(null);

    const focusTimer = window.setTimeout(() => {
      if (!editingItem) {
        titleInputRef.current?.focus();
      } else {
        modalShellRef.current?.focus();
      }
    }, 60);

    return () => {
      window.clearTimeout(focusTimer);
      clearPendingBlurAutoSave();
      clearSavedFadeTimer();
      if (nextFocusTimerRef.current !== null) {
        window.clearTimeout(nextFocusTimerRef.current);
        nextFocusTimerRef.current = null;
      }
      document.body.style.overflow = prevOverflow;
      const prevEl = previousFocusRef.current;
      if (prevEl && document.contains(prevEl)) {
        window.requestAnimationFrame(() => prevEl.focus());
      }
    };
  }, [isOpen, editingItem?.id, defaultCurrency, defaultCategory]); // eslint-disable-line react-hooks/exhaustive-deps

  const computeSlashPlacement = (blockId: string): 'bottom' | 'top' => {
    const scrollEl = scrollContainerRef.current;
    const rowEl = blockRowRefs.current.get(blockId);
    if (!scrollEl || !rowEl) return 'bottom';
    const scrollRect = scrollEl.getBoundingClientRect();
    const rowRect = rowEl.getBoundingClientRect();
    const spaceBelow = scrollRect.bottom - rowRect.bottom;
    const spaceAbove = rowRect.top - scrollRect.top;
    return spaceBelow < 260 && spaceAbove > spaceBelow ? 'top' : 'bottom';
  };

  const focusBlock = (blockId: string, toEndOrOffset: boolean | number = true) => {
    window.requestAnimationFrame(() => {
      const el = blockRefs.current.get(blockId);
      if (!el) return;
      if (typeof toEndOrOffset === 'number') {
        focusEditableElement(el, toEndOrOffset);
      } else {
        focusEditableElement(el, toEndOrOffset ? 'end' : 'start');
      }
    });
  };

  // Cover is completely independent from inline body image blocks:
  // setting a body image as cover copies its mediaId, and deleting the body image never clears the cover.
  const effectiveCoverId = draft.coverHidden ? null : draft.coverImageId;

  const resolveMediaSrc = (mediaId: string): string => {
    if (fallbackImgIds[mediaId]) {
      return spotwayApi.getMediaFallbackUrl(mediaId);
    }
    return mediaMap[mediaId] || '';
  };

  const handleMediaImgError = (mediaId: string) => {
    if (!fallbackImgIds[mediaId]) {
      const fb = spotwayApi.getMediaFallbackUrl(mediaId);
      if (fb !== mediaMap[mediaId]) {
        setFallbackImgIds((prev) => ({ ...prev, [mediaId]: true }));
        return;
      }
    }
    setFailedImgIds((prev) => ({ ...prev, [mediaId]: true }));
  };

  const coverUrl =
    effectiveCoverId && !failedImgIds[effectiveCoverId] ? resolveMediaSrc(effectiveCoverId) : '';

  const deleteBlocksByIds = (ids: string[]) => {
    if (!ids.length) return;
    const idSet = new Set(ids);
    let focusTargetId: string | null = null;
    setDraft((prev) => {
      const remaining = prev.blocks.filter((b) => !idSet.has(b.id));
      if (remaining.length > 0) {
        return { ...prev, blocks: remaining };
      }
      const freshId = uid('blk');
      focusTargetId = freshId;
      return {
        ...prev,
        blocks: [{ id: freshId, type: 'paragraph', text: '' }],
      };
    });
    setSelectedBlockIds([]);
    setBlockMenu(null);
    setSlashMenu(null);
    if (focusTargetId) {
      focusBlock(focusTargetId, 0);
    }
  };

  const getBlockDragLabel = (block: DocBlock): string => {
    if (block.type === 'image') {
      return block.caption?.trim() || '图片块';
    }
    if (block.type === 'divider') return '分割线';
    if (block.type === 'table') {
      const r = block.rows.length;
      const c = block.rows[0]?.length ?? 0;
      return `表格（${r}×${c}）`;
    }
    const text = block.text.trim();
    if (!text) {
      if (block.type === 'heading') return `H${block.level ?? 2} 标题`;
      if (block.type === 'todo') return '待办项';
      if (block.type === 'bullet') return '无序列表';
      if (block.type === 'numbered') return '有序列表';
      if (block.type === 'quote') return '引用块';
      if (block.type === 'callout') return '提示框';
      return '正文段落';
    }
    return text.length > 22 ? `${text.slice(0, 22)}…` : text;
  };

  const turnBlockInto = (blockId: string, target: TurnIntoTarget) => {
    setDraft((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) => {
        if (b.id !== blockId || !isTextualBlock(b)) return b;
        const common = {
          id: b.id,
          text: b.text,
          ...(b.html ? { html: b.html } : {}),
          ...(b.textColor ? { textColor: b.textColor } : {}),
          ...(b.bgColor ? { bgColor: b.bgColor } : {}),
        };
        if (target.type === 'heading') {
          return { ...common, type: 'heading', level: target.level };
        }
        if (target.type === 'todo') {
          return {
            ...common,
            type: 'todo',
            checked: b.type === 'todo' ? b.checked : false,
          };
        }
        if (target.type === 'callout') {
          return {
            ...common,
            type: 'callout',
            icon: b.type === 'callout' ? b.icon ?? 'lightbulb' : 'lightbulb',
          };
        }
        return { ...common, type: target.type };
      }),
    }));
  };

  const setBlockColor = (
    blockId: string,
    channel: 'textColor' | 'bgColor',
    value: string,
  ) => {
    setDraft((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) => {
        if (b.id !== blockId || !isTextualBlock(b)) return b;
        return {
          ...b,
          [channel]: value || undefined,
        };
      }),
    }));
  };

  const duplicateBlock = (idx: number) => {
    const src = draft.blocks[idx];
    if (!src) return;
    const copyId = uid('blk');
    const cloned: DocBlock =
      src.type === 'table'
        ? {
            ...src,
            id: copyId,
            rows: src.rows.map((row) =>
              row.map((cell) => ({ ...cell, id: uid('cell') })),
            ),
          }
        : { ...src, id: copyId };
    setDraft((prev) => {
      const next = [...prev.blocks];
      next.splice(idx + 1, 0, cloned);
      return { ...prev, blocks: next };
    });
    if (isTextualBlock(cloned)) {
      focusBlock(copyId, true);
    }
  };

  const cycleCalloutIcon = (blockId: string) => {
    setDraft((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) => {
        if (b.id !== blockId || b.type !== 'callout') return b;
        const curIdx = CALLOUT_ICONS.findIndex((i) => i.id === (b.icon ?? 'lightbulb'));
        const nextIcon = CALLOUT_ICONS[(curIdx + 1) % CALLOUT_ICONS.length].id;
        return { ...b, icon: nextIcon };
      }),
    }));
  };

  const handleBlockHandlePointerDown = (
    block: DocBlock,
    e: React.PointerEvent<HTMLButtonElement>,
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    let startedDrag = false;
    let latestDropIndex = blocksRef.current.findIndex((b) => b.id === block.id);
    if (latestDropIndex < 0) latestDropIndex = 0;

    const currentSelected = selectedBlockIdsRef.current;
    const movingIds = currentSelected.includes(block.id)
      ? blocksRef.current
          .filter((b) => currentSelected.includes(b.id))
          .map((b) => b.id)
      : [block.id];

    const dragLabel =
      movingIds.length > 1
        ? `移动 ${movingIds.length} 个内容块`
        : getBlockDragLabel(block);

    const computeDropIndex = (clientY: number) => {
      const list = blocksRef.current;
      for (let i = 0; i < list.length; i++) {
        const el = blockRowRefs.current.get(list[i].id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (clientY < rect.top + rect.height / 2) {
          return i;
        }
      }
      return list.length;
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      cancelActiveBlockDragRef.current = null;
    };

    const onCancel = () => {
      cleanup();
      setBlockDrag(null);
    };

    cancelActiveBlockDragRef.current = onCancel;

    const onMove = (ev: PointerEvent) => {
      if (!startedDrag) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
        startedDrag = true;
        setSlashMenu(null);
        setBlockMenu(null);
        (document.activeElement as HTMLElement | null)?.blur?.();
        window.getSelection()?.removeAllRanges();
      }

      const scrollEl = scrollContainerRef.current;
      if (scrollEl) {
        const sr = scrollEl.getBoundingClientRect();
        if (ev.clientY < sr.top + 56) {
          scrollEl.scrollTop -= 14;
        } else if (ev.clientY > sr.bottom - 56) {
          scrollEl.scrollTop += 14;
        }
      }

      latestDropIndex = computeDropIndex(ev.clientY);
      setBlockDrag({
        draggingIds: movingIds,
        label: dragLabel,
        dropIndex: latestDropIndex,
        clientX: ev.clientX,
        clientY: ev.clientY,
      });
    };

    const onUp = (ev: PointerEvent) => {
      cleanup();
      if (startedDrag) {
        const movingSet = new Set(movingIds);
        setDraft((prev) => {
          const beforeCount = prev.blocks
            .slice(0, latestDropIndex)
            .filter((b) => movingSet.has(b.id)).length;
          const remaining = prev.blocks.filter((b) => !movingSet.has(b.id));
          const moved = prev.blocks.filter((b) => movingSet.has(b.id));
          const insertAt = Math.max(
            0,
            Math.min(remaining.length, latestDropIndex - beforeCount),
          );
          remaining.splice(insertAt, 0, ...moved);
          return { ...prev, blocks: remaining };
        });
        setBlockDrag(null);
        return;
      }

      // Click without dragging: Shift range-select, Cmd/Ctrl toggle, or open block menu
      const list = blocksRef.current;
      if (ev.shiftKey && selectionAnchorRef.current) {
        const aIdx = list.findIndex((b) => b.id === selectionAnchorRef.current);
        const bIdx = list.findIndex((b) => b.id === block.id);
        if (aIdx >= 0 && bIdx >= 0) {
          const lo = Math.min(aIdx, bIdx);
          const hi = Math.max(aIdx, bIdx);
          setSelectedBlockIds(list.slice(lo, hi + 1).map((b) => b.id));
          setBlockMenu(null);
          modalShellRef.current?.focus({ preventScroll: true });
          return;
        }
      }

      if (ev.metaKey || ev.ctrlKey) {
        setSelectedBlockIds((prev) =>
          prev.includes(block.id)
            ? prev.filter((id) => id !== block.id)
            : [...prev, block.id],
        );
        selectionAnchorRef.current = block.id;
        setBlockMenu(null);
        modalShellRef.current?.focus({ preventScroll: true });
        return;
      }

      selectionAnchorRef.current = block.id;
      setSlashMenu(null);
      setBlockMenu((prev) => {
        if (prev?.blockId === block.id) {
          return null;
        }
        setSelectedBlockIds([block.id]);
        return {
          blockId: block.id,
          placement: computeSlashPlacement(block.id),
        };
      });
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || blockDrag) return;
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl) return;

    const scrollRect = scrollEl.getBoundingClientRect();
    // Ignore clicks on native scrollbar track
    if (e.clientX >= scrollRect.right - 14) return;

    const target = e.target as HTMLElement | null;
    if (!target) return;

    // Never hijack interactive controls, header/properties, cover, menus, bubble toolbar, table buttons, or selection bar
    if (
      target.closest(
        '.sw-doc-cover, .sw-doc-ghost-controls, .sw-doc-title-wrap, .sw-doc-props, .sw-doc-slash-menu, .sw-doc-block-menu, .sw-doc-selection-bar, .sw-rich-bubble, .sw-doc-table-toolbar, .sw-doc-table-add-col, .sw-doc-table-add-row, .sw-doc-callout-icon-btn, .sw-doc-gutter-add, .sw-doc-gutter-drag, .sw-doc-img-overlay, .sw-doc-img-caption, button, a, [role="menu"], [role="checkbox"]',
      )
    ) {
      return;
    }

    const editorEl = editorRegionRef.current;
    if (!editorEl) return;
    const editorTop = editorEl.getBoundingClientRect().top;
    // Only engage marquee selection below the divider / inside editor region
    if (e.clientY < editorTop - 16) {
      if (selectedBlockIdsRef.current.length > 0) setSelectedBlockIds([]);
      return;
    }

    const startedTextEl = target.closest(
      'textarea, input, [data-rich-editable="true"]',
    ) as HTMLElement | null;
    const startedRowEl = startedTextEl?.closest<HTMLElement>('[data-block-id]') ?? null;
    const originBlockId = startedRowEl?.dataset.blockId ?? null;
    const originRowRect = startedRowEl?.getBoundingClientRect() ?? null;

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const anchorX = startClientX - scrollRect.left + scrollEl.scrollLeft;
    const anchorY = startClientY - scrollRect.top + scrollEl.scrollTop;
    let activeMarquee = false;

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    const onMove = (ev: PointerEvent) => {
      if (!activeMarquee) {
        if (originBlockId && originRowRect) {
          // Inside a single text block: allow normal character text selection until cursor crosses out of this row
          if (ev.clientY >= originRowRect.top - 4 && ev.clientY <= originRowRect.bottom + 4) {
            return;
          }
        } else if (Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY) < 6) {
          return;
        }
        activeMarquee = true;
        setSlashMenu(null);
        setBlockMenu(null);
        (document.activeElement as HTMLElement | null)?.blur?.();
        window.getSelection()?.removeAllRanges();
        modalShellRef.current?.focus({ preventScroll: true });
      }

      ev.preventDefault();
      window.getSelection()?.removeAllRanges();

      const sr = scrollEl.getBoundingClientRect();
      if (ev.clientY < sr.top + 56) {
        scrollEl.scrollTop -= 14;
      } else if (ev.clientY > sr.bottom - 56) {
        scrollEl.scrollTop += 14;
      }

      const curX = ev.clientX - sr.left + scrollEl.scrollLeft;
      const curY = ev.clientY - sr.top + scrollEl.scrollTop;

      const left = Math.min(anchorX, curX);
      const top = Math.min(anchorY, curY);
      const width = Math.abs(curX - anchorX);
      const height = Math.abs(curY - anchorY);

      setMarqueeBox({ left, top, width, height });

      // Convert marquee to viewport coordinates for exact intersection with block rows
      const vLeft = sr.left + left - scrollEl.scrollLeft;
      const vTop = sr.top + top - scrollEl.scrollTop;
      const vRight = vLeft + width;
      const vBottom = vTop + height;

      const hitIds: string[] = [];
      for (const blk of blocksRef.current) {
        const rowEl = blockRowRefs.current.get(blk.id);
        if (!rowEl) continue;
        const rr = rowEl.getBoundingClientRect();
        const verticalHit = rr.bottom >= vTop && rr.top <= vBottom;
        if (!verticalHit) continue;
        if (originBlockId) {
          hitIds.push(blk.id);
        } else {
          // Allow slight horizontal generosity so dragging down in the page margin still selects smoothly
          const horizontalHit = rr.right + 40 >= vLeft && rr.left - 64 <= vRight;
          if (horizontalHit) hitIds.push(blk.id);
        }
      }
      setSelectedBlockIds(hitIds);
      if (hitIds.length > 0) {
        selectionAnchorRef.current = hitIds[0];
      }
    };

    const onUp = () => {
      cleanup();
      if (activeMarquee) {
        suppressTailClickRef.current = true;
        window.requestAnimationFrame(() => {
          suppressTailClickRef.current = false;
        });
        setMarqueeBox(null);
        if (selectedBlockIdsRef.current.length > 0) {
          modalShellRef.current?.focus({ preventScroll: true });
        }
      } else if (!originBlockId && selectedBlockIdsRef.current.length > 0) {
        setSelectedBlockIds([]);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const triggerImageUpload = (
    afterBlockId?: string | null,
    intent: 'append' | 'replaceCover' = 'append',
  ) => {
    uploadIntentRef.current = intent;
    insertAfterBlockRef.current = afterBlockId ?? focusedBlockId;
    fileInputRef.current?.click();
  };

  const applySlashCommand = (cmdId: SlashCmdId) => {
    if (!slashMenu) return;
    const { blockId, mode } = slashMenu;
    setSlashMenu(null);

    if (cmdId === 'image') {
      if (mode === 'replace') {
        setDraft((prev) => ({
          ...prev,
          blocks: prev.blocks.map((b) =>
            b.id === blockId && isTextualBlock(b) ? { ...b, text: '', html: undefined } : b,
          ),
        }));
      }
      triggerImageUpload(blockId, 'append');
      return;
    }

    const newId = uid('blk');
    const afterDividerParaId = cmdId === 'divider' ? uid('blk') : null;
    setDraft((prev) => {
      const idx = prev.blocks.findIndex((b) => b.id === blockId);
      if (idx < 0) return prev;
      const next = [...prev.blocks];

      if (mode === 'replace') {
        const existing = next[idx];
        const isSlashQuery =
          isTextualBlock(existing) && existing.text.trim().startsWith('/');
        const strippedText = isTextualBlock(existing)
          ? isSlashQuery
            ? ''
            : existing.text
          : '';
        const strippedHtml =
          isTextualBlock(existing) && !isSlashQuery ? existing.html : undefined;
        next[idx] = createBlockFromCmd(cmdId, blockId, strippedText, strippedHtml);
        if (afterDividerParaId && idx === next.length - 1) {
          next.splice(idx + 1, 0, { id: afterDividerParaId, type: 'paragraph', text: '' });
        }
        return { ...prev, blocks: next };
      }

      const inserted = createBlockFromCmd(cmdId, newId, '');
      next.splice(idx + 1, 0, inserted);
      if (afterDividerParaId && idx + 1 === next.length - 1) {
        next.splice(idx + 2, 0, { id: afterDividerParaId, type: 'paragraph', text: '' });
      }
      return { ...prev, blocks: next };
    });

    if (cmdId === 'divider') {
      if (afterDividerParaId) focusBlock(afterDividerParaId, false);
    } else if (cmdId !== 'table') {
      focusBlock(mode === 'replace' ? blockId : newId);
    }
  };

  // Modal-level keyboard controller: Slash Menu nav + Multi-select delete + Cmd/Ctrl+S + Cmd/Ctrl(+Shift)+Enter + Tab trap + guarded Escape
  const latestKeyHandlersRef = useRef({
    applySlashCommand,
    handleSafeClose,
    deleteBlocksByIds,
    submitDocument: (_continueCreating?: boolean) => {},
    saveInPlace: (_source: 'shortcut' | 'blur') => false as boolean,
  });
  latestKeyHandlersRef.current.applySlashCommand = applySlashCommand;
  latestKeyHandlersRef.current.handleSafeClose = handleSafeClose;
  latestKeyHandlersRef.current.deleteBlocksByIds = deleteBlocksByIds;

  useEffect(() => {
    if (!isOpen) return undefined;
    const resetDrag = () => {
      dragDepthRef.current = 0;
      setIsDragging(false);
    };
    const onWindowBlur = () => {
      if (hasSubModalOpen) return;
      clearPendingBlurAutoSave();
      latestKeyHandlersRef.current.saveInPlace('blur');
    };
    window.addEventListener('dragend', resetDrag);
    window.addEventListener('drop', resetDrag);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('dragend', resetDrag);
      window.removeEventListener('drop', resetDrag);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [isOpen, hasSubModalOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (blockDrag && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancelActiveBlockDragRef.current?.();
        return;
      }

      if (slashMenu) {
        const list = filteredSlashRef.current;
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          if (list.length > 0) {
            setSlashMenu((prev) =>
              prev ? { ...prev, activeIndex: (prev.activeIndex + 1) % list.length } : null,
            );
          }
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          if (list.length > 0) {
            setSlashMenu((prev) =>
              prev
                ? {
                    ...prev,
                    activeIndex: (prev.activeIndex - 1 + list.length) % list.length,
                  }
                : null,
            );
          }
          return;
        }
        if (e.key === 'Enter') {
          if (e.isComposing || e.keyCode === 229) return;
          if (list.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            const pickedCmd = list[Math.min(slashMenu.activeIndex, list.length - 1)];
            if (pickedCmd) {
              latestKeyHandlersRef.current.applySlashCommand(pickedCmd.id);
            }
            return;
          }
          setSlashMenu(null);
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setSlashMenu(null);
          return;
        }
      }

      if (
        (e.key === 'Backspace' || e.key === 'Delete') &&
        selectedBlockIdsRef.current.length > 0 &&
        !hasSubModalOpen
      ) {
        const active = document.activeElement as HTMLElement | null;
        const isEditingText =
          active?.tagName === 'INPUT' ||
          active?.tagName === 'TEXTAREA' ||
          active?.isContentEditable;
        if (!isEditingText) {
          e.preventDefault();
          e.stopPropagation();
          latestKeyHandlersRef.current.deleteBlocksByIds(selectedBlockIdsRef.current);
          return;
        }
      }

      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        e.key.toLowerCase() === 's' &&
        !hasSubModalOpen
      ) {
        if (e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        e.stopPropagation();
        clearPendingBlurAutoSave();
        latestKeyHandlersRef.current.saveInPlace('shortcut');
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !hasSubModalOpen) {
        if (e.isComposing || e.keyCode === 229) return;
        if (document.querySelector('[data-menu-panel], [data-beui-popover]')) return;
        e.preventDefault();
        e.stopPropagation();
        latestKeyHandlersRef.current.submitDocument(e.shiftKey);
        return;
      }

      if (e.key === 'Tab' && !hasSubModalOpen && modalShellRef.current) {
        const activeEl = document.activeElement as Element | null;
        if (
          activeEl?.closest(
            '[data-menu-panel], [data-beui-popover], [data-toast-region], .sw-doc-table-wrap',
          )
        ) {
          return;
        }
        cycleTab(e, modalShellRef.current);
        return;
      }

      if (e.key === 'Escape') {
        if (hasSubModalOpen) return;
        if (blockMenu) {
          e.preventDefault();
          setBlockMenu(null);
          return;
        }
        if (selectedBlockIdsRef.current.length > 0) {
          e.preventDefault();
          setSelectedBlockIds([]);
          return;
        }
        // Let any open BeUI Popover / DropdownMenu close itself without dismissing the editor
        if (document.querySelector('[data-menu-panel], [data-beui-popover]')) return;
        e.preventDefault();
        latestKeyHandlersRef.current.handleSafeClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, hasSubModalOpen, slashMenu, blockMenu, blockDrag]);

  useEffect(() => {
    if (!slashMenu) return undefined;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest('[data-slash-trigger]')) return;
      if (slashMenuRef.current && !slashMenuRef.current.contains(target as Node)) {
        setSlashMenu(null);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [slashMenu]);

  useEffect(() => {
    if (!blockMenu) return undefined;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest('[data-block-handle]')) return;
      if (blockMenuRef.current && !blockMenuRef.current.contains(target as Node)) {
        setBlockMenu(null);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [blockMenu]);

  const docHeadings = useMemo(
    () =>
      draft.blocks
        .filter(
          (b): b is Extract<DocBlock, { type: 'heading' }> =>
            b.type === 'heading' && Boolean(b.text.trim()),
        )
        .map((b) => ({ id: b.id, text: b.text.trim(), level: b.level ?? 2 })),
    [draft.blocks],
  );

  const docCharCount = useMemo(() => {
    let count = 0;
    for (const b of draft.blocks) {
      if (b.type === 'divider' || b.type === 'image') continue;
      if (b.type === 'table') {
        for (const row of b.rows) {
          for (const cell of row) count += cell.text.trim().length;
        }
      } else {
        count += b.text.trim().length;
      }
    }
    return count;
  }, [draft.blocks]);

  if (!isOpen || typeof document === 'undefined') return null;

  const itemCategory = draft.category;
  const isTransport = itemCategory === 'transport';
  const isStay = itemCategory === 'stay';
  const canHaveBackups = supportsBackupLocations(itemCategory);
  const canHaveRating = supportsRating(itemCategory);
  const canHavePerCapita = supportsPerCapita(itemCategory);

  const staySpan = isStay
    ? getStaySpanInfo(
        { category: 'stay', dayId: draft.dayId, checkoutDayId: draft.checkoutDayId },
        days,
      )
    : null;
  const transportSpan = isTransport
    ? getTransportSpanInfo(
        { category: 'transport', dayId: draft.dayId, checkoutDayId: draft.checkoutDayId },
        days,
      )
    : null;
  const checkInDayIdx = staySpan ? staySpan.checkInIdx : -1;
  const checkOutDayIdx = staySpan ? staySpan.checkOutIdx : -1;
  const checkInDayDateShort =
    checkInDayIdx >= 0 ? formatDayDate(startDate, checkInDayIdx).split(' ')[0] : '';
  const checkOutDayDateShort =
    checkOutDayIdx >= 0 ? formatDayDate(startDate, checkOutDayIdx).split(' ')[0] : '';

  const handleSwitchDraftCategory = (nextCat: GuideCategory) => {
    setDraft((prev) => {
      if (prev.category === nextCat) return prev;
      if (nextCat === 'stay') {
        const inIdx = prev.dayId ? days.findIndex((d) => d.id === prev.dayId) : -1;
        const autoOut =
          inIdx >= 0 ? days[Math.min(days.length - 1, inIdx + 1)]?.id ?? prev.dayId : null;
        const stayOpenStart = prev.openStart || prev.openEnd ? prev.openStart : '00:00';
        const stayOpenEnd = prev.openStart || prev.openEnd ? prev.openEnd : '00:00';
        return {
          ...prev,
          category: 'stay',
          checkoutDayId: prev.checkoutDayId ?? autoOut,
          backupLocations: [],
          closedDays: [],
          perCapitaAmount: '',
          openStart: stayOpenStart,
          openEnd: stayOpenEnd,
          openSlots: [{ start: stayOpenStart, end: stayOpenEnd }],
          arrivalTime: prev.arrivalTime || '',
          departureTime: '',
          suggestedDurationMin: null,
        };
      }
      return {
        ...prev,
        category: nextCat,
        checkoutDayId: null,
        checkInTime: '',
        checkOutTime: '',
        stayBudgetMode: 'total',
        ...(supportsBackupLocations(nextCat) ? {} : { backupLocations: [] }),
        ...(supportsRating(nextCat) ? {} : { rating: null }),
        ...(supportsPerCapita(nextCat) ? {} : { perCapitaAmount: '' }),
        ...(prev.category === 'stay' && prev.openStart === '00:00' && prev.openEnd === '00:00'
          ? { openStart: '', openEnd: '', openSlots: [] }
          : {}),
      };
    });
  };

  const transportTz = getTransportTimezoneSummary(
    draft.coordsLocation,
    draft.destLocation,
    startDate,
  );
  const isCrossTzTransport = isTransport && transportTz.isCrossTimezone;
  const singleLocTz = resolveLocationTimezone(draft.coordsLocation);

  const singleTzPickerHint = buildTimePickerTimezoneHint(singleLocTz, startDate, false);
  const startTimeTzHint = isCrossTzTransport
    ? buildTimePickerTimezoneHint(transportTz.originTz, startDate, true)
    : singleTzPickerHint;
  const endTimeTzHint = isCrossTzTransport
    ? buildTimePickerTimezoneHint(transportTz.destTz, startDate, true)
    : singleTzPickerHint;

  const linkedTzOpts = {
    originOffsetMin: isCrossTzTransport ? transportTz.originOffsetMin : null,
    destOffsetMin: isCrossTzTransport ? transportTz.destOffsetMin : null,
    allowOvernight: true,
    explicitDayDiff: transportSpan?.dayDiff ?? null,
  };

  const arrMin = timeToMin(draft.arrivalTime);
  const depMin = timeToMin(draft.departureTime);
  const elapsedEval = computeCrossTzElapsed({
    startMin: arrMin,
    endMin: depMin,
    originOffsetMin: isCrossTzTransport ? transportTz.originOffsetMin : null,
    destOffsetMin: isCrossTzTransport ? transportTz.destOffsetMin : null,
    allowOvernight: true,
    explicitDayDiff: transportSpan?.dayDiff ?? null,
  });
  const invalidTimeOrder = !isStay && elapsedEval.invalid;
  const arrivalDayOffset = elapsedEval.dayOffset;

  const scheduledDayIdx = draft.dayId ? days.findIndex((d) => d.id === draft.dayId) : -1;
  const scheduledDow =
    scheduledDayIdx >= 0 ? getDayOfWeekForDayIndex(startDate, scheduledDayIdx) : null;
  const closedDayWarning =
    !isTransport && !isStay && scheduledDayIdx >= 0
      ? checkClosedOnScheduledDay(
          { category: itemCategory, closedDays: draft.closedDays },
          startDate,
          scheduledDayIdx,
          { detail: true, dayLabel: `Day ${scheduledDayIdx + 1}` },
        )
      : null;

  const businessHoursWarning =
    !invalidTimeOrder && !isTransport && !isStay
      ? checkOutsideBusinessHours(
          {
            category: itemCategory,
            arrivalTime: draft.arrivalTime,
            departureTime: draft.departureTime,
            openStart: draft.openStart,
            openEnd: draft.openEnd,
            openSlots: draft.openSlots,
          },
          { detail: true },
        ) || ''
      : '';

  const checkInAdvisory = isStay
    ? checkStayTimeAdvisory(
        {
          category: 'stay',
          openStart: draft.openStart,
          openEnd: draft.openEnd,
          checkInTime: draft.checkInTime,
          checkOutTime: draft.checkOutTime,
        },
        draft.arrivalTime,
        'checkin',
      )
    : null;
  const checkOutAdvisory = isStay
    ? checkStayTimeAdvisory(
        {
          category: 'stay',
          openStart: draft.openStart,
          openEnd: draft.openEnd,
          checkInTime: draft.checkInTime,
          checkOutTime: draft.checkOutTime,
        },
        draft.departureTime,
        'checkout',
      )
    : null;

  const isScheduledUnlocated = Boolean(draft.dayId && !draft.coordsLocation);

  const selectedDayIdx = draft.dayId ? days.findIndex((d) => d.id === draft.dayId) : -1;
  const selectedDaySub = selectedDayIdx >= 0 ? formatDayDate(startDate, selectedDayIdx) : '';
  const selectedDayLabel = isStay && staySpan
    ? staySpan.nights > 0
      ? `${staySpan.label}（${staySpan.nightsLabel}）`
      : staySpan.label
    : selectedDayIdx >= 0
      ? `Day ${selectedDayIdx + 1}${selectedDaySub ? `（${selectedDaySub}）` : ''}`
      : '';

  const curObj = CURRENCIES.find((c) => c.code === draft.budgetCurrency) || CURRENCIES[0];
  const perCapitaCurObj =
    CURRENCIES.find((c) => c.code === draft.perCapitaCurrency) || CURRENCIES[0];

  const handleDocScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    const pct = maxScroll > 24 ? Math.min(100, Math.max(0, (el.scrollTop / maxScroll) * 100)) : 0;
    setDocScrollPct(pct);
    setShowDocBackTop(el.scrollTop > 300);

    if (docHeadings.length >= 2 && Date.now() >= docTocLockUntilRef.current) {
      if (maxScroll > 0 && el.scrollTop >= maxScroll - 8) {
        setActiveDocHeadingId(docHeadings[docHeadings.length - 1].id);
      } else {
        const threshold = el.getBoundingClientRect().top + 112;
        let current = docHeadings[0].id;
        for (const h of docHeadings) {
          const row = blockRowRefs.current.get(h.id);
          if (row && row.getBoundingClientRect().top <= threshold) {
            current = h.id;
          }
        }
        setActiveDocHeadingId(current);
      }
    }
  };

  const scrollToDocHeading = (headingId: string) => {
    const container = scrollContainerRef.current;
    const row = blockRowRefs.current.get(headingId);
    if (!container || !row) return;
    docTocLockUntilRef.current = Date.now() + 950;
    setActiveDocHeadingId(headingId);
    const targetTop =
      row.getBoundingClientRect().top -
      container.getBoundingClientRect().top +
      container.scrollTop -
      20;
    container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
  };

  const scrollDocToTop = () => {
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openSummaryText = (() => {
    if (isTransport) return '';
    if (isStay) {
      return formatStayReceptionLabel({ openStart: draft.openStart, openEnd: draft.openEnd });
    }
    return formatOpenHoursSummary(
      { openStart: draft.openStart, openEnd: draft.openEnd, openSlots: draft.openSlots },
      itemCategory,
    );
  })();

  const handleFiles = async (fileList: FileList | File[], afterBlockId?: string | null) => {
    const arr = Array.from(fileList || []);
    if (!arr.length) return;
    const intent = uploadIntentRef.current;
    uploadIntentRef.current = 'append';

    setUploadError('');
    setUploading(true);
    const addedIds: string[] = [];
    for (const f of arr) {
      if (!f.type.startsWith('image/')) {
        setUploadError('仅支持图片格式（JPG / PNG / WebP 等）');
        continue;
      }
      if (f.size > 10 * 1024 * 1024) {
        setUploadError('单张图片请小于 10MB');
        continue;
      }
      try {
        const { blob, filename } = await compressImageToBlob(f);
        const uploaded = await spotwayApi.uploadMedia(blob, filename);
        onRegisterMedia(uploaded.id, uploaded.url);
        addedIds.push(uploaded.id);
      } catch {
        setUploadError('部分图片上传失败，请重试');
      }
    }
    setUploading(false);
    if (addedIds.length) {
      if (intent === 'replaceCover') {
        insertAfterBlockRef.current = null;
        setDraft((prev) => ({
          ...prev,
          coverImageId: addedIds[0],
          coverHidden: false,
        }));
        return;
      }

      const targetAfter = afterBlockId ?? insertAfterBlockRef.current ?? focusedBlockId;
      insertAfterBlockRef.current = null;
      const newImageBlocks: DocBlock[] = addedIds.map((imageId) => ({
        id: uid('blk'),
        type: 'image',
        imageId,
        caption: '',
      }));
      const trailingPara: DocBlock = { id: uid('blk'), type: 'paragraph', text: '' };

      setDraft((prev) => {
        const idx = targetAfter ? prev.blocks.findIndex((b) => b.id === targetAfter) : -1;
        const nextBlocks = [...prev.blocks];
        if (idx >= 0) {
          const cur = nextBlocks[idx];
          if (cur.type === 'paragraph' && (!cur.text.trim() || cur.text.trim() === '/')) {
            nextBlocks.splice(idx, 1, ...newImageBlocks, trailingPara);
          } else {
            nextBlocks.splice(idx + 1, 0, ...newImageBlocks);
            if (idx + 1 + newImageBlocks.length >= nextBlocks.length) {
              nextBlocks.push(trailingPara);
            }
          }
        } else {
          nextBlocks.push(...newImageBlocks, trailingPara);
        }
        return {
          ...prev,
          blocks: nextBlocks,
          coverImageId: prev.coverImageId ?? (!prev.coverHidden ? addedIds[0] : null),
        };
      });
    }
  };

  const appendQuickBlock = (cmdId: SlashCmdId) => {
    if (cmdId === 'image') {
      triggerImageUpload(draft.blocks[draft.blocks.length - 1]?.id || null, 'append');
      return;
    }
    const newId = uid('blk');
    const trailingParaId = cmdId === 'divider' || cmdId === 'table' ? uid('blk') : null;
    const newBlk = createBlockFromCmd(cmdId, newId, '');
    setDraft((prev) => {
      const last = prev.blocks[prev.blocks.length - 1];
      if (last && last.type === 'paragraph' && !last.text.trim()) {
        const replaced = { ...newBlk, id: last.id };
        const base = [...prev.blocks.slice(0, -1), replaced];
        if (trailingParaId) base.push({ id: trailingParaId, type: 'paragraph', text: '' });
        return { ...prev, blocks: base };
      }
      const base = [...prev.blocks, newBlk];
      if (trailingParaId) base.push({ id: trailingParaId, type: 'paragraph', text: '' });
      return { ...prev, blocks: base };
    });
    if (cmdId === 'divider') {
      if (trailingParaId) focusBlock(trailingParaId, false);
    } else if (cmdId !== 'table') {
      const last = draft.blocks[draft.blocks.length - 1];
      const focusId = last && last.type === 'paragraph' && !last.text.trim() ? last.id : newId;
      focusBlock(focusId);
    }
  };

  const moveBlock = (fromIdx: number, delta: -1 | 1) => {
    const toIdx = fromIdx + delta;
    if (toIdx < 0 || toIdx >= draft.blocks.length) return;
    setDraft((prev) => {
      const next = [...prev.blocks];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return { ...prev, blocks: next };
    });
  };

  const handleTextBlockChange = (
    blockId: string,
    nextVal: { text: string; html: string },
  ) => {
    const plain = nextVal.text;
    const curBlock = draft.blocks.find((b) => b.id === blockId);

    if (curBlock && curBlock.type === 'paragraph') {
      // Markdown H1–H6 shortcuts (# .. ###### + space)
      const headingMatch = plain.match(/^(#{1,6})\s$/);
      if (headingMatch) {
        const level = headingMatch[1].length as HeadingLevel;
        setSlashMenu(null);
        setDraft((prev) => ({
          ...prev,
          blocks: prev.blocks.map((b) =>
            b.id === blockId ? { id: b.id, type: 'heading', level, text: '' } : b,
          ),
        }));
        focusBlock(blockId, 0);
        return;
      }
      if (plain === '- ' || plain === '* ') {
        setSlashMenu(null);
        setDraft((prev) => ({
          ...prev,
          blocks: prev.blocks.map((b) =>
            b.id === blockId ? { id: b.id, type: 'bullet', text: '' } : b,
          ),
        }));
        focusBlock(blockId, 0);
        return;
      }
      if (plain === '1. ') {
        setSlashMenu(null);
        setDraft((prev) => ({
          ...prev,
          blocks: prev.blocks.map((b) =>
            b.id === blockId ? { id: b.id, type: 'numbered', text: '' } : b,
          ),
        }));
        focusBlock(blockId, 0);
        return;
      }
      if (plain === '[] ' || plain === '[ ] ') {
        setSlashMenu(null);
        setDraft((prev) => ({
          ...prev,
          blocks: prev.blocks.map((b) =>
            b.id === blockId ? { id: b.id, type: 'todo', text: '', checked: false } : b,
          ),
        }));
        focusBlock(blockId, 0);
        return;
      }
      if (plain === '> ' || plain === '》 ') {
        setSlashMenu(null);
        setDraft((prev) => ({
          ...prev,
          blocks: prev.blocks.map((b) =>
            b.id === blockId ? { id: b.id, type: 'quote', text: '' } : b,
          ),
        }));
        focusBlock(blockId, 0);
        return;
      }
      if (plain === '---') {
        setSlashMenu(null);
        const afterId = uid('blk');
        setDraft((prev) => {
          const idx = prev.blocks.findIndex((b) => b.id === blockId);
          if (idx < 0) return prev;
          const next = [...prev.blocks];
          next[idx] = { id: blockId, type: 'divider' };
          next.splice(idx + 1, 0, { id: afterId, type: 'paragraph', text: '' });
          return { ...prev, blocks: next };
        });
        focusBlock(afterId, false);
        return;
      }
    }

    // Live-filterable Slash Command menu (`/` followed by optional search token)
    if (plain.startsWith('/') && plain.length <= 16 && !/\s/.test(plain)) {
      const q = plain.slice(1);
      setSlashMenu((prev) => ({
        blockId,
        mode: 'replace',
        query: q,
        activeIndex: 0,
        placement:
          prev?.blockId === blockId ? prev.placement : computeSlashPlacement(blockId),
      }));
    } else if (slashMenu?.blockId === blockId && slashMenu.mode === 'replace') {
      setSlashMenu(null);
    }

    setDraft((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) =>
        b.id === blockId && isTextualBlock(b)
          ? {
              ...b,
              text: nextVal.text,
              html: nextVal.html || undefined,
            }
          : b,
      ),
    }));
  };

  const handleTextBlockKeyDown = (
    block: TextualDocBlock,
    idx: number,
    e: React.KeyboardEvent<HTMLDivElement>,
  ) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      if (
        (block.type === 'bullet' ||
          block.type === 'numbered' ||
          block.type === 'todo' ||
          block.type === 'quote' ||
          block.type === 'callout') &&
        !block.text.trim()
      ) {
        setDraft((prev) => ({
          ...prev,
          blocks: prev.blocks.map((b) =>
            b.id === block.id ? { id: b.id, type: 'paragraph', text: '' } : b,
          ),
        }));
        focusBlock(block.id, 0);
        return;
      }

      const { beforeText, beforeHtml, afterText, afterHtml } = splitEditableAtCaret(
        e.currentTarget,
      );
      const newId = uid('blk');
      const nextBlock: DocBlock =
        block.type === 'bullet'
          ? { id: newId, type: 'bullet', text: afterText, html: afterHtml || undefined }
          : block.type === 'numbered'
            ? { id: newId, type: 'numbered', text: afterText, html: afterHtml || undefined }
            : block.type === 'todo'
              ? {
                  id: newId,
                  type: 'todo',
                  text: afterText,
                  html: afterHtml || undefined,
                  checked: false,
                }
              : {
                  id: newId,
                  type: 'paragraph',
                  text: afterText,
                  html: afterHtml || undefined,
                };

      setDraft((prev) => {
        const next = [...prev.blocks];
        next[idx] = {
          ...block,
          text: beforeText,
          html: beforeHtml || undefined,
        };
        next.splice(idx + 1, 0, nextBlock);
        return { ...prev, blocks: next };
      });
      focusBlock(newId, false);
      return;
    }

    // Backspace at caret start: unformat non-paragraph -> paragraph, or merge paragraph into previous textual block
    if (e.key === 'Backspace' && isCaretAtStart(e.currentTarget)) {
      if (block.type !== 'paragraph') {
        e.preventDefault();
        setDraft((prev) => ({
          ...prev,
          blocks: prev.blocks.map((b) =>
            b.id === block.id
              ? {
                  id: b.id,
                  type: 'paragraph',
                  text: block.text,
                  ...(block.html ? { html: block.html } : {}),
                  ...(block.textColor ? { textColor: block.textColor } : {}),
                  ...(block.bgColor ? { bgColor: block.bgColor } : {}),
                }
              : b,
          ),
        }));
        focusBlock(block.id, 0);
        return;
      }

      if (idx > 0) {
        const prevBlock = draft.blocks[idx - 1];
        if (prevBlock && isTextualBlock(prevBlock)) {
          e.preventDefault();
          const joinOffset = prevBlock.text.length;
          const mergedHtml =
            blockHtmlOrEscapedText(prevBlock.text, prevBlock.html) +
            blockHtmlOrEscapedText(block.text, block.html);
          setDraft((prev) => {
            const next = [...prev.blocks];
            const target = next[idx - 1];
            if (target && isTextualBlock(target)) {
              next[idx - 1] = {
                ...target,
                text: target.text + block.text,
                html: mergedHtml || undefined,
              };
              next.splice(idx, 1);
            }
            return { ...prev, blocks: next };
          });
          focusBlock(prevBlock.id, joinOffset);
          return;
        }
        if (block.text === '' && draft.blocks.length > 1) {
          e.preventDefault();
          const prevTextBlock = [...draft.blocks.slice(0, idx)]
            .reverse()
            .find((b) => isTextualBlock(b));
          setDraft((prev) => ({
            ...prev,
            blocks: prev.blocks.filter((b) => b.id !== block.id),
          }));
          if (prevTextBlock) focusBlock(prevTextBlock.id, true);
          return;
        }
      }
    }

    if (e.key === 'ArrowUp' && isCaretAtStart(e.currentTarget)) {
      const prevText = [...draft.blocks.slice(0, idx)]
        .reverse()
        .find((b) => isTextualBlock(b));
      if (prevText) {
        e.preventDefault();
        focusBlock(prevText.id, true);
      }
    } else if (e.key === 'ArrowDown' && isCaretAtEnd(e.currentTarget)) {
      const nextText = draft.blocks.slice(idx + 1).find((b) => isTextualBlock(b));
      if (nextText) {
        e.preventDefault();
        focusBlock(nextText.id, false);
      }
    }
  };

  const resetForNextCreate = () => {
    const next = buildInitialDraft(null, defaultCurrency, defaultDayId, draft.category, days);
    initialSnapshotRef.current = serializeDraftForDirtyCheck(next);
    persistedIdRef.current = undefined;
    persistedItemRef.current = null;
    createPromiseRef.current = null;
    setHasPersisted(false);
    sessionUndoRecordedRef.current = false;
    clearPendingBlurAutoSave();
    clearSavedFadeTimer();
    dragDepthRef.current = 0;
    uploadIntentRef.current = 'append';

    setDraft(next);
    setSaveFeedback({ state: 'idle', seq: 0 });
    inFlightSaveCountRef.current = 0;
    setSavingInFlight(false);
    setSaveError(false);
    setCatPickerOpen(false);
    setQuietSavedVisible(false);
    setNameErr(false);
    setUploadError('');
    setUploading(false);
    setIsDragging(false);
    setSlashMenu(null);
    setBlockMenu(null);
    setSelectedBlockIds([]);
    setBlockDrag(null);
    setMarqueeBox(null);
    selectionAnchorRef.current = null;
    setFailedImgIds({});
    setFocusedBlockId(next.blocks[0]?.id || null);
    setPropsCollapsed(false);
    setExpandedBackupId(null);
    setDocScrollPct(0);
    setShowDocBackTop(false);
    setActiveDocHeadingId(null);

    scrollContainerRef.current?.scrollTo?.({ top: 0, behavior: 'auto' });
    if (nextFocusTimerRef.current !== null) {
      window.clearTimeout(nextFocusTimerRef.current);
    }
    nextFocusTimerRef.current = window.setTimeout(() => {
      nextFocusTimerRef.current = null;
      titleInputRef.current?.focus();
    }, 60);
  };

  const buildSavePayload = (
    resolvedMainLocation: MainLocation,
  ): Omit<GuideItem, 'id' | 'createdAt' | 'updatedAt'> => {
    const budgetNum = parseBudgetDraftNum(draft.budgetAmount);

    const derived = deriveItemContentFromBlocks(draft.blocks);

    const resolvedDestLocation: ConfirmedLocation | null =
      isTransport && draft.destLocation
        ? {
            mode: 'coords',
            name: draft.destLocation.name,
            address: draft.destLocation.address,
            lat: draft.destLocation.lat,
            lng: draft.destLocation.lng,
            provider: draft.destLocation.provider,
            placeId: draft.destLocation.placeId,
            timezone:
              draft.destLocation.timezone ||
              resolveTimezoneFromCoords(draft.destLocation.lat, draft.destLocation.lng),
          }
        : null;

    const normalizedCheckoutDayId = isStay
      ? draft.dayId
        ? draft.checkoutDayId ?? draft.dayId
        : null
      : isTransport
        ? draft.dayId && draft.checkoutDayId && draft.checkoutDayId !== draft.dayId
          ? draft.checkoutDayId
          : null
        : undefined;

    const syncedOpen = syncOpenHoursFields(
      draft.openSlots.length > 0
        ? draft.openSlots
        : draft.openStart || draft.openEnd
          ? [{ start: draft.openStart, end: draft.openEnd }]
          : [],
    );

    const resolvedBudget = (() => {
      if (isStay && draft.stayBudgetMode === 'nightly') {
        const effNights = Math.max(1, staySpan?.nights ?? 0);
        const parsedNights = draft.stayNightlyAmounts
          .slice(0, effNights)
          .map(parseBudgetDraftNum);
        const total = computeNightlyBudgetTotal(parsedNights, effNights);
        if (total === null) return null;
        return {
          amount: total,
          currency: draft.budgetCurrency,
          stayMode: 'nightly' as const,
          nightlyAmounts: parsedNights,
        };
      }
      if (budgetNum === null) return null;
      return {
        amount: budgetNum,
        currency: draft.budgetCurrency,
        ...(isStay ? { stayMode: 'total' as const } : {}),
      };
    })();

    return {
      category: itemCategory,
      name: draft.name.trim(),
      dayId: draft.dayId,
      ...(isStay || isTransport ? { checkoutDayId: normalizedCheckoutDayId } : {}),
      mainLocation: resolvedMainLocation,
      ...(isTransport ? { destinationLocation: resolvedDestLocation } : {}),
      backupLocations: canHaveBackups
        ? draft.backupLocations.map((bk) => {
            const bkSynced = syncOpenHoursFields(getNormalizedOpenSlots(bk));
            return {
              ...bk,
              openStart: bkSynced.openStart,
              openEnd: bkSynced.openEnd,
              openSlots: bkSynced.openSlots,
              ...(bk.closedDays !== undefined ? { closedDays: normalizeClosedDays(bk.closedDays) } : {}),
              ...(canHaveRating ? { rating: normalizeRating(bk.rating) } : { rating: undefined }),
            };
          })
        : [],
      openStart: syncedOpen.openStart,
      openEnd: syncedOpen.openEnd,
      openSlots: syncedOpen.openSlots,
      closedDays: isStay ? [] : normalizeClosedDays(draft.closedDays),
      ...(isStay
        ? {
            checkInTime: draft.checkInTime,
            checkOutTime: draft.checkOutTime,
          }
        : {}),
      ...(canHaveRating ? { rating: normalizeRating(draft.rating) } : { rating: null }),
      ...(canHavePerCapita
        ? (() => {
            const pcNum = parseBudgetDraftNum(draft.perCapitaAmount);
            return {
              perCapita:
                pcNum !== null
                  ? { amount: pcNum, currency: draft.perCapitaCurrency }
                  : null,
            };
          })()
        : { perCapita: null }),
      suggestedDurationMin: isStay ? null : draft.suggestedDurationMin,
      arrivalTime: draft.arrivalTime,
      departureTime: draft.departureTime,
      budget: resolvedBudget,
      note: derived.note,
      imageIds: derived.imageIds,
      coverImageId: effectiveCoverId,
      contentBlocks: derived.contentBlocks,
    };
  };

  const getCurrentMainLocation = (sourceDraft: DraftState = draft): MainLocation =>
    sourceDraft.coordsLocation
      ? {
          mode: 'coords',
          name: sourceDraft.coordsLocation.name,
          address: sourceDraft.coordsLocation.address,
          lat: sourceDraft.coordsLocation.lat,
          lng: sourceDraft.coordsLocation.lng,
          provider: sourceDraft.coordsLocation.provider,
          placeId: sourceDraft.coordsLocation.placeId,
          timezone:
            sourceDraft.coordsLocation.timezone ||
            resolveTimezoneFromCoords(
              sourceDraft.coordsLocation.lat,
              sourceDraft.coordsLocation.lng,
            ),
        }
      : null;

  const finalizeSave = (
    resolvedMainLocation: MainLocation,
    opts: {
      continueCreating?: boolean;
      keepOpen?: boolean;
      silent?: boolean;
      overridePayload?: Omit<GuideItem, 'id' | 'createdAt' | 'updatedAt'>;
      overrideDraft?: DraftState;
    } = {},
  ): void => {
    const {
      continueCreating = false,
      keepOpen = false,
      silent = false,
      overridePayload,
      overrideDraft,
    } = opts;
    const activeDraft = overrideDraft ?? draft;
    const payload = overridePayload ?? buildSavePayload(resolvedMainLocation);
    const syncedDraft: DraftState =
      resolvedMainLocation?.mode === 'coords' && !activeDraft.coordsLocation
        ? {
            ...activeDraft,
            coordsLocation: {
              name: resolvedMainLocation.name,
              address: resolvedMainLocation.address,
              lat: resolvedMainLocation.lat,
              lng: resolvedMainLocation.lng,
              provider: resolvedMainLocation.provider,
              placeId: resolvedMainLocation.placeId,
              timezone: resolvedMainLocation.timezone,
            },
          }
        : activeDraft;
    const submittedSnapshot = serializeDraftForDirtyCheck(syncedDraft);

    const runSave = async (): Promise<GuideItem | null> => {
      inFlightSaveCountRef.current += 1;
      setSavingInFlight(true);
      setSaveError(false);
      try {
        // If an initial POST create is still in flight, wait for it so follow-up saves PATCH with its ID
        if (!persistedIdRef.current && createPromiseRef.current) {
          const created = await createPromiseRef.current;
          if (!created) {
            setSaveError(true);
            return null;
          }
        }

        const targetId = persistedIdRef.current;
        const saveOpts = {
          silent,
          recordUndo: !sessionUndoRecordedRef.current,
        };
        const maybePromise = onSave(payload, targetId, saveOpts);
        const promise = Promise.resolve(maybePromise);
        if (!targetId) {
          createPromiseRef.current = promise;
        }
        const saved = await promise;
        if (!targetId && createPromiseRef.current === promise) {
          createPromiseRef.current = null;
        }
        if (!saved) {
          setSaveError(true);
          return null;
        }

        persistedIdRef.current = saved.id;
        persistedItemRef.current = saved;
        setHasPersisted(true);
        setCatPickerOpen(false);
        sessionUndoRecordedRef.current = true;

        // Reconcile server-authoritative timezone into local draft without clobbering newer user edits
        const serverMainTz =
          saved.mainLocation?.mode === 'coords' ? saved.mainLocation.timezone : undefined;
        const serverDestTz =
          saved.destinationLocation?.mode === 'coords'
            ? saved.destinationLocation.timezone
            : undefined;
        let reconciledDraft = syncedDraft;
        if (
          (serverMainTz &&
            syncedDraft.coordsLocation &&
            syncedDraft.coordsLocation.timezone !== serverMainTz) ||
          (serverDestTz &&
            syncedDraft.destLocation &&
            syncedDraft.destLocation.timezone !== serverDestTz)
        ) {
          reconciledDraft = {
            ...syncedDraft,
            ...(serverMainTz && syncedDraft.coordsLocation
              ? { coordsLocation: { ...syncedDraft.coordsLocation, timezone: serverMainTz } }
              : {}),
            ...(serverDestTz && syncedDraft.destLocation
              ? { destLocation: { ...syncedDraft.destLocation, timezone: serverDestTz } }
              : {}),
          };
        }

        const reconciledSnapshot = serializeDraftForDirtyCheck(reconciledDraft);
        const latestNow = serializeDraftForDirtyCheck(latestDraftRef.current);
        if (latestNow === submittedSnapshot || latestNow === reconciledSnapshot) {
          initialSnapshotRef.current = reconciledSnapshot;
          if (reconciledDraft !== syncedDraft) {
            setDraft((prev) => ({
              ...prev,
              ...(serverMainTz &&
              prev.coordsLocation &&
              prev.coordsLocation.lat === syncedDraft.coordsLocation?.lat &&
              prev.coordsLocation.lng === syncedDraft.coordsLocation?.lng
                ? { coordsLocation: { ...prev.coordsLocation, timezone: serverMainTz } }
                : {}),
              ...(serverDestTz &&
              prev.destLocation &&
              prev.destLocation.lat === syncedDraft.destLocation?.lat &&
              prev.destLocation.lng === syncedDraft.destLocation?.lng
                ? { destLocation: { ...prev.destLocation, timezone: serverDestTz } }
                : {}),
            }));
          }
        }

        setSaveFeedback((prev) => ({ state: 'saved', seq: prev.seq + 1 }));
        if (keepOpen) {
          flashQuietSaved();
          if (resolvedMainLocation?.mode === 'coords' && !activeDraft.coordsLocation) {
            setDraft(reconciledDraft);
          }
          return saved;
        }

        if (continueCreating && !editingItem) {
          resetForNextCreate();
        } else {
          onClose();
        }
        return saved;
      } catch {
        setSaveError(true);
        return null;
      } finally {
        inFlightSaveCountRef.current = Math.max(0, inFlightSaveCountRef.current - 1);
        if (inFlightSaveCountRef.current === 0) {
          setSavingInFlight(false);
        }
      }
    };

    void runSave();
  };

  const handleSwapBackupInDrawer = (backupId: string) => {
    if (!canHaveBackups || !draft.coordsLocation) return;
    const targetBackup = draft.backupLocations.find((b) => b.id === backupId);
    if (!targetBackup) return;
    const prevMain = draft.coordsLocation;
    const mainOpenSynced = syncOpenHoursFields(
      draft.openSlots.length > 0
        ? draft.openSlots
        : draft.openStart || draft.openEnd
          ? [{ start: draft.openStart, end: draft.openEnd }]
          : [],
    );
    const backupOpenSynced = syncOpenHoursFields(getNormalizedOpenSlots(targetBackup));
    const demotedBackup: BackupLocation = {
      id: uid('bk'),
      name: prevMain.name,
      address: prevMain.address,
      lat: prevMain.lat,
      lng: prevMain.lng,
      provider: prevMain.provider,
      placeId: prevMain.placeId,
      openStart: mainOpenSynced.openStart,
      openEnd: mainOpenSynced.openEnd,
      openSlots: mainOpenSynced.openSlots,
      closedDays: normalizeClosedDays(draft.closedDays),
      ...(canHaveRating ? { rating: normalizeRating(draft.rating) } : {}),
    };
    const nextMainCoords: PickedCoords = {
      name: targetBackup.name,
      address: targetBackup.address,
      lat: targetBackup.lat,
      lng: targetBackup.lng,
      provider: targetBackup.provider,
      placeId: targetBackup.placeId,
      timezone:
        resolveTimezoneFromCoords(targetBackup.lat, targetBackup.lng) || prevMain.timezone,
    };
    const nextDraft: DraftState = {
      ...draft,
      coordsLocation: nextMainCoords,
      openStart: backupOpenSynced.openStart,
      openEnd: backupOpenSynced.openEnd,
      openSlots: backupOpenSynced.openSlots,
      closedDays: normalizeClosedDays(targetBackup.closedDays),
      ...(canHaveRating ? { rating: normalizeRating(targetBackup.rating) } : {}),
      backupLocations: [
        demotedBackup,
        ...draft.backupLocations.filter((b) => b.id !== backupId),
      ],
    };
    setDraft(nextDraft);
    setExpandedBackupId(null);

    if (persistedIdRef.current && nextDraft.name.trim()) {
      const prevBase = buildSavePayload(getCurrentMainLocation(nextDraft));
      const swappedPayload: Omit<GuideItem, 'id' | 'createdAt' | 'updatedAt'> = {
        ...prevBase,
        mainLocation: getCurrentMainLocation(nextDraft),
        openStart: backupOpenSynced.openStart,
        openEnd: backupOpenSynced.openEnd,
        openSlots: backupOpenSynced.openSlots,
        closedDays: normalizeClosedDays(targetBackup.closedDays),
        ...(canHaveRating ? { rating: normalizeRating(targetBackup.rating) } : {}),
        backupLocations: nextDraft.backupLocations,
      };
      finalizeSave(swappedPayload.mainLocation, {
        keepOpen: true,
        silent: false,
        overridePayload: swappedPayload,
        overrideDraft: nextDraft,
      });
    }
  };

  const hasIncompleteOpenSlot =
    draft.openSlots.some((s) => Boolean(s.start) !== Boolean(s.end)) ||
    draft.backupLocations.some((bk) =>
      (bk.openSlots ?? []).some((s) => Boolean(s.start) !== Boolean(s.end)),
    );

  const canAutoSaveSilently = Boolean(
    !uploading &&
      draft.name.trim() &&
      !invalidTimeOrder &&
      !hasIncompleteOpenSlot,
  );

  const saveInPlace = (source: 'shortcut' | 'blur'): boolean => {
    if (uploading) return false;
    clearPendingBlurAutoSave();
    if (source === 'blur') {
      // Only auto-save silently on blur once the item already exists (prevents premature category lock during creation)
      if (!persistedIdRef.current || !isDirty || !canAutoSaveSilently) return false;
      finalizeSave(getCurrentMainLocation(), { keepOpen: true, silent: true });
      return true;
    }

    // Explicit Cmd/Ctrl+S or Save-button click: validate + persist in-place (keeping editor open)
    const scrollBehavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
    if (!draft.name.trim()) {
      setNameErr(true);
      titleInputRef.current?.scrollIntoView({ block: 'center', behavior: scrollBehavior });
      titleInputRef.current?.focus({ preventScroll: true });
      return false;
    }
    if (invalidTimeOrder) {
      timeRowRef.current?.scrollIntoView({ block: 'center', behavior: scrollBehavior });
      const depBtn = timeRowRef.current?.querySelector<HTMLButtonElement>(
        'button[aria-label="选择离开时间"], button[aria-label="选择抵达时间"]',
      );
      depBtn?.focus({ preventScroll: true });
      return false;
    }
    if (!isDirty && persistedIdRef.current && !saveError) {
      setSaveFeedback((prev) => ({ state: 'saved', seq: prev.seq + 1 }));
      flashQuietSaved();
      return true;
    }
    finalizeSave(getCurrentMainLocation(), { keepOpen: true, silent: true });
    return true;
  };

  const submitDocument = (continueCreating = false) => {
    if (uploading || savingInFlight) return;
    clearPendingBlurAutoSave();
    const shouldContinue = Boolean(continueCreating && !editingItem);

    // If already persisted & clean, immediately advance to a fresh draft or close cleanly
    if (persistedIdRef.current && !isDirty && !saveError) {
      if (shouldContinue) {
        resetForNextCreate();
        onNotify?.('已保存，可继续新增');
      } else {
        onClose();
      }
      return;
    }

    const scrollBehavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
    if (!draft.name.trim()) {
      setNameErr(true);
      titleInputRef.current?.scrollIntoView({ block: 'center', behavior: scrollBehavior });
      titleInputRef.current?.focus({ preventScroll: true });
      return;
    }
    if (invalidTimeOrder) {
      timeRowRef.current?.scrollIntoView({ block: 'center', behavior: scrollBehavior });
      const depBtn = timeRowRef.current?.querySelector<HTMLButtonElement>(
        'button[aria-label="选择离开时间"], button[aria-label="选择抵达时间"]',
      );
      depBtn?.focus({ preventScroll: true });
      return;
    }

    finalizeSave(getCurrentMainLocation(), {
      continueCreating: shouldContinue,
      keepOpen: false,
      silent: false,
    });
  };

  const handleCancelCreate = () => {
    clearPendingBlurAutoSave();
    if (uploading && onRequestConfirm) {
      onRequestConfirm({
        title: '图片仍在上传，确认取消？',
        message: '现在取消会中断上传并放弃当前新建草稿。',
        confirmLabel: '放弃并关闭',
        isDanger: true,
        onConfirm: onClose,
      });
      return;
    }
    const hasDraftContent = Boolean(
      draft.name.trim() ||
        docCharCount > 0 ||
        draft.coordsLocation ||
        draft.destLocation ||
        draft.coverImageId ||
        draft.blocks.some((b) => b.type === 'image'),
    );
    if (isDirty && hasDraftContent && onRequestConfirm) {
      onRequestConfirm({
        title: '放弃未保存的新建草稿？',
        message: '当前内容尚未保存，取消后将不会创建该清单项。',
        confirmLabel: '放弃草稿',
        isDanger: true,
        onConfirm: onClose,
      });
      return;
    }
    onClose();
  };

  handleSafeCloseRef.current = () => {
    clearPendingBlurAutoSave();
    if (uploading && onRequestConfirm) {
      onRequestConfirm({
        title: '图片仍在上传，确认关闭？',
        message: '现在关闭会中断上传并丢失未保存编辑。',
        confirmLabel: '仍然关闭',
        isDanger: true,
        onConfirm: onClose,
      });
      return;
    }
    if (isDirty) {
      if (canAutoSaveSilently) {
        finalizeSave(getCurrentMainLocation(), { keepOpen: false, silent: true });
        return;
      }
      // Brand-new blank draft with no title and no body content -> dismiss silently
      if (!persistedIdRef.current && !draft.name.trim() && docCharCount === 0 && !draft.coordsLocation) {
        onClose();
        return;
      }
      if (onRequestConfirm) {
        const blockReason = !draft.name.trim()
          ? '标题为空，无法自动保存。'
          : '时段设置存在冲突，无法自动保存。';
        onRequestConfirm({
          title: '放弃未保存的更改？',
          message: blockReason,
          confirmLabel: '放弃更改',
          isDanger: true,
          onConfirm: onClose,
        });
        return;
      }
    }
    onClose();
  };

  const scheduleBlurAutoSave = () => {
    if (hasSubModalOpen || uploading) return;
    clearPendingBlurAutoSave();
    blurAutoSaveTimerRef.current = window.setTimeout(() => {
      blurAutoSaveTimerRef.current = null;
      latestKeyHandlersRef.current.saveInPlace('blur');
    }, 150);
  };

  latestKeyHandlersRef.current.submitDocument = submitDocument;
  latestKeyHandlersRef.current.saveInPlace = saveInPlace;

  const applyEndpointLocation = (
    field: 'coordsLocation' | 'destLocation',
    nextLoc: PickedCoords | null,
  ) => {
    setDraft((prev) => {
      const next = { ...prev, [field]: nextLoc };
      if (isTransport && next.arrivalTime && next.departureTime) {
        const nextTz = getTransportTimezoneSummary(
          next.coordsLocation,
          next.destLocation,
          startDate,
        );
        const nextSpan = getTransportSpanInfo(
          { category: 'transport', dayId: next.dayId, checkoutDayId: next.checkoutDayId },
          days,
        );
        const evalRes = computeCrossTzElapsed({
          startMin: timeToMin(next.arrivalTime),
          endMin: timeToMin(next.departureTime),
          originOffsetMin: nextTz.isCrossTimezone ? nextTz.originOffsetMin : null,
          destOffsetMin: nextTz.isCrossTimezone ? nextTz.destOffsetMin : null,
          allowOvernight: true,
          explicitDayDiff: nextSpan?.dayDiff ?? null,
        });
        if (!evalRes.invalid && evalRes.durationMin !== null) {
          next.suggestedDurationMin = evalRes.durationMin;
        }
      }
      return next;
    });
  };

  const openMainMapPicker = () =>
    onRequestMapPick({
      title: isTransport
        ? draft.coordsLocation
          ? '更换出发地'
          : '选择出发地'
        : isStay
          ? draft.coordsLocation
            ? '更换酒店位置'
            : '选择酒店位置'
          : draft.coordsLocation
            ? '更换主地点'
            : '选择主地点',
      initialQuery: draft.coordsLocation?.name || draft.name,
      initialLoc: draft.coordsLocation,
      onPicked: (loc) => applyEndpointLocation('coordsLocation', loc),
    });

  const openDestMapPicker = () =>
    onRequestMapPick({
      title: draft.destLocation ? '更换目的地' : '选择目的地',
      initialQuery: draft.destLocation?.name || draft.name,
      initialLoc: draft.destLocation,
      onPicked: (loc) => applyEndpointLocation('destLocation', loc),
    });

  const saveMorphState: 'uploading' | 'saving' | 'error' | 'dirty' | 'saved' = uploading
    ? 'uploading'
    : savingInFlight
      ? 'saving'
      : saveError
        ? 'error'
        : !hasPersisted || isDirty
          ? 'dirty'
          : 'saved';

  const renderTimeTzField = (opts: {
    value: string;
    placeholder?: string;
    ariaLabel: string;
    clearAriaLabel: string;
    onChange: (val: string) => void;
  }) => (
    <div className="sw-time-tz-pill" data-filled={opts.value ? 'true' : undefined}>
      <MinuteTimePickerPopup
        value={opts.value}
        placeholder={opts.placeholder ?? '选填'}
        ariaLabel={opts.ariaLabel}
        timezoneHint={singleTzPickerHint}
        triggerVariant="segment"
        onChange={opts.onChange}
      />
      {opts.value && singleLocTz && singleTzPickerHint && (
        <span className="sw-time-tz-suffix tabular-nums">
          {singleTzPickerHint.city && (
            <span className="sw-tz-city">{singleTzPickerHint.city}</span>
          )}
          {singleTzPickerHint.gmt ? (
            <span className="sw-tz-gmt">{singleTzPickerHint.gmt}</span>
          ) : (
            <span>{singleTzPickerHint.label}</span>
          )}
        </span>
      )}
      {opts.value && (
        <button
          type="button"
          className="sw-time-tz-clear"
          aria-label={opts.clearAriaLabel}
          title="清空"
          onClick={() => opts.onChange('')}
        >
          <X className="size-3" strokeWidth={2} />
        </button>
      )}
    </div>
  );

  return createPortal(
    <>
      <div
        className="sw-doc-modal-backdrop fixed inset-0 bg-foreground/25 backdrop-blur-[3px]"
        style={{ zIndex: 300 }}
        aria-hidden="true"
        onClick={handleSafeClose}
      />
      <div
        ref={modalShellRef}
        tabIndex={-1}
        className="sw-doc-modal-shell"
        style={{ zIndex: 301 }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shopping_doc_heading"
        onBlurCapture={scheduleBlurAutoSave}
        onPaste={(e) => {
          if (e.clipboardData?.files?.length) {
            e.preventDefault();
            handleFiles(e.clipboardData.files);
          }
        }}
        onDragEnter={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault();
            dragDepthRef.current += 1;
            setIsDragging(true);
          }
        }}
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault();
            if (!isDragging) setIsDragging(true);
          }
        }}
        onDragLeave={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) {
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
            if (dragDepthRef.current === 0) {
              setIsDragging(false);
            }
          }
        }}
        onDrop={(e) => {
          dragDepthRef.current = 0;
          setIsDragging(false);
          if (e.dataTransfer?.files?.length) {
            e.preventDefault();
            handleFiles(e.dataTransfer.files);
          }
        }}
      >
        <h2 id="shopping_doc_heading" className="sr-only">
          {editingItem
            ? `编辑${getCategoryMeta(itemCategory).label}项：${draft.name.trim() || editingItem.name}`
            : `新建${getCategoryMeta(itemCategory).label}项`}
        </h2>

        {/* Minimal Notion-style Top Document Bar */}
        <header className="sw-doc-topbar">
          <div className="sw-doc-topbar-left">
            {!editingItem && !hasPersisted ? (
              <BePopover
                isOpen={catPickerOpen}
                onClose={() => setCatPickerOpen(false)}
                placement="bottom-start"
                zIndex={340}
                label="选择清单分类"
                panelClassName="sw-doc-cat-picker-panel"
                trigger={(tp) => (
                  <button
                    ref={tp.ref as React.RefCallback<HTMLButtonElement>}
                    type="button"
                    className="sw-doc-cat-switch-btn"
                    data-open={catPickerOpen ? 'true' : undefined}
                    aria-expanded={tp['aria-expanded']}
                    aria-haspopup="listbox"
                    aria-label={`选择分类，当前：${getCategoryMeta(itemCategory).label}`}
                    onClick={() => setCatPickerOpen((prev) => !prev)}
                  >
                    <CategoryPill category={itemCategory} size="sm" />
                    <ChevronDown
                      className="sw-doc-cat-switch-chev size-3 text-muted-foreground"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  </button>
                )}
                content={() => (
                  <div
                    className="sw-doc-cat-picker"
                    role="listbox"
                    aria-label="选择清单分类"
                  >
                    {CATEGORY_STICKER_LIST.map((cat) => {
                      const active = cat.id === itemCategory;
                      const styleVars = {
                        '--cat-accent': cat.accent,
                        '--cat-tint': cat.tint,
                        '--cat-shadow-rgb': cat.shadowRgb,
                      } as React.CSSProperties;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className="sw-doc-cat-option"
                          data-active={active ? 'true' : undefined}
                          style={styleVars}
                          onClick={() => {
                            handleSwitchDraftCategory(cat.id);
                            setCatPickerOpen(false);
                          }}
                        >
                          <span className="sw-doc-cat-sticker" aria-hidden="true">
                            <CategoryStickerGlyph category={cat.id} size={30} />
                          </span>
                          <span className="sw-doc-cat-option-text">
                            <span className="sw-doc-cat-option-name">{cat.label}</span>
                            <span className="sw-doc-cat-option-sub">{cat.subtitle}</span>
                          </span>
                          <span className="sw-doc-cat-check" aria-hidden="true">
                            {active ? <Check className="size-3" strokeWidth={2.6} /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              />
            ) : (
              <CategoryPill category={itemCategory} size="sm" />
            )}
            <span className="sw-doc-breadcrumb-sep" aria-hidden="true">/</span>
            <span className="sw-doc-breadcrumb-title">
              {draft.name.trim() || (editingItem ? '编辑文档' : `新建${getCategoryMeta(itemCategory).label}`)}
            </span>
            {isStay && staySpan ? (
              <span className="sw-doc-day-chip tabular-nums">
                <Calendar className="size-3" strokeWidth={1.7} aria-hidden="true" />
                <span>
                  {staySpan.shortLabel}
                  {staySpan.nights > 0 ? ` · ${staySpan.nightsLabel}` : ''}
                </span>
              </span>
            ) : isTransport && transportSpan?.isCrossDay ? (
              <span className="sw-doc-day-chip tabular-nums">
                <Calendar className="size-3" strokeWidth={1.7} aria-hidden="true" />
                <span>
                  {transportSpan.shortLabel} · {transportSpan.spanBadge}
                </span>
              </span>
            ) : selectedDayIdx >= 0 ? (
              <span className="sw-doc-day-chip tabular-nums">
                <Calendar className="size-3" strokeWidth={1.7} aria-hidden="true" />
                <span>Day {selectedDayIdx + 1}</span>
              </span>
            ) : null}
          </div>

          <div className="sw-doc-topbar-right">
            {docHeadings.length >= 2 && (
              <span className="sw-doc-toc-dropdown-wrap">
                <DropdownMenu>
                  <DropdownMenuTrigger>
                    <button
                      type="button"
                      className="sw-doc-toc-trigger"
                      aria-label="文档章节目录"
                    >
                      <List className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                      <span>目录</span>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-48 max-w-64">
                    {docHeadings.map((h) => (
                      <DropdownMenuItem
                        key={h.id}
                        onSelect={() => scrollToDocHeading(h.id)}
                        className="truncate"
                      >
                        <span
                          className="truncate"
                          style={{ paddingLeft: h.level >= 3 ? `${(h.level - 2) * 10}px` : undefined }}
                        >
                          {h.text}
                        </span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </span>
            )}
            {(editingItem || persistedItemRef.current) && onDelete && (
              <>
                <BeIconButton
                  icon={<Trash2 className="size-4" strokeWidth={1.5} aria-hidden="true" />}
                  label="删除此项"
                  showTooltip
                  variant="ghost"
                  className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:ring-destructive/40"
                  onClick={() => {
                    clearPendingBlurAutoSave();
                    onDelete(persistedItemRef.current ?? editingItem!);
                  }}
                />
                <span className="sw-doc-topbar-sep" aria-hidden="true" />
              </>
            )}
            {!hasPersisted && (
              <span className="sw-doc-topbar-cancel">
                <Button variant="ghost" size="sm" onClick={handleCancelCreate}>
                  取消
                </Button>
              </span>
            )}
            {!editingItem && (
              <Button
                variant="secondary"
                size="sm"
                disabled={uploading || savingInFlight}
                onClick={() => submitDocument(true)}
              >
                <span className="sw-doc-cta-full">保存并继续新增</span>
                <span className="sw-doc-cta-short">保存并继续</span>
              </Button>
            )}
            <Tooltip
              content={
                saveMorphState === 'saved'
                  ? '已同步保存（快捷键 ⌘S）'
                  : saveMorphState === 'error'
                    ? '保存未成功，点击重试'
                    : saveMorphState === 'uploading'
                      ? '图片上传完成后可保存'
                      : '立即保存（快捷键 ⌘S）'
              }
              openOnTap={false}
            >
              <button
                type="button"
                className="sw-doc-save-morph"
                data-state={saveMorphState}
                data-celebrate={
                  saveMorphState === 'saved' && quietSavedVisible ? 'true' : undefined
                }
                disabled={saveMorphState === 'uploading' || saveMorphState === 'saving'}
                aria-live="polite"
                onClick={() => saveInPlace('shortcut')}
              >
                <span className="sw-doc-save-glyph" aria-hidden="true">
                  {saveMorphState === 'saving' || saveMorphState === 'uploading' ? (
                    <span className="sw-doc-save-spinner" />
                  ) : saveMorphState === 'error' ? (
                    <AlertCircle className="size-3.5" strokeWidth={2.1} />
                  ) : saveMorphState === 'saved' ? (
                    <svg
                      key={`chk_${saveFeedback.seq}`}
                      className="sw-doc-save-check-svg"
                      width="13"
                      height="13"
                      viewBox="0 0 14 14"
                      fill="none"
                    >
                      <path
                        className="sw-doc-save-check-path"
                        d="M2.6 7.3L5.6 10.3L11.5 4.1"
                        stroke="currentColor"
                        strokeWidth="2.1"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  ) : (
                    <span className="sw-doc-save-beacon" />
                  )}
                </span>
                <span className="sw-doc-save-label">
                  {saveMorphState === 'uploading'
                    ? '上传中'
                    : saveMorphState === 'saving'
                      ? '保存中'
                      : saveMorphState === 'error'
                        ? '重试保存'
                        : saveMorphState === 'saved'
                          ? '已保存'
                          : '保存'}
                </span>
              </button>
            </Tooltip>
            <BeIconButton
              icon={<X className="size-4" strokeWidth={1.75} aria-hidden="true" />}
              label="关闭 (Esc)"
              aria-label="关闭"
              showTooltip
              variant="ghost"
              onClick={handleSafeClose}
            />
          </div>
        </header>

        {/* Ultra-thin reading/scroll progress hairline for long documents */}
        <div
          className="sw-doc-progress-track"
          data-visible={docScrollPct > 0.5 ? 'true' : undefined}
          aria-hidden="true"
        >
          <div className="sw-doc-progress-fill" style={{ width: `${docScrollPct}%` }} />
        </div>

        {/* Sticky Dismissible Upload Error Banner */}
        {uploadError && (
          <div className="sw-doc-error-banner" role="alert">
            <span className="inline-flex min-w-0 items-center gap-2">
              <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{uploadError}</span>
            </span>
            <button
              type="button"
              className="sw-doc-error-close"
              aria-label="关闭错误提示"
              onClick={() => setUploadError('')}
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Full-Page Scrollable Notion Canvas */}
        <div
          ref={scrollContainerRef}
          className="sw-doc-scroll"
          data-dragging={isDragging ? 'true' : undefined}
          data-selecting={marqueeBox ? 'true' : undefined}
          data-reordering={blockDrag ? 'true' : undefined}
          onScroll={handleDocScroll}
          onPointerDown={handleCanvasPointerDown}
        >
          {marqueeBox && (
            <div
              className="sw-doc-marquee-rect"
              style={{
                left: marqueeBox.left,
                top: marqueeBox.top,
                width: marqueeBox.width,
                height: marqueeBox.height,
              }}
              aria-hidden="true"
            />
          )}
          {/* Synced Notion Cover Strip */}
          {coverUrl && effectiveCoverId && (
            <div className="sw-doc-cover">
              <img
                src={coverUrl}
                alt={draft.name || '封面图'}
                onError={() => handleMediaImgError(effectiveCoverId)}
              />
              <div className="sw-doc-cover-actions">
                <button
                  type="button"
                  className="sw-doc-cover-pill"
                  disabled={uploading}
                  onClick={() => triggerImageUpload(null, 'replaceCover')}
                >
                  <Camera className="size-3.5" aria-hidden="true" />
                  <span>{uploading ? '处理中…' : '更换封面'}</span>
                </button>
                <button
                  type="button"
                  className="sw-doc-cover-pill"
                  disabled={uploading}
                  onClick={() =>
                    setDraft((p) => ({
                      ...p,
                      coverHidden: true,
                      coverImageId: null,
                    }))
                  }
                >
                  <X className="size-3.5" aria-hidden="true" />
                  <span>移除封面</span>
                </button>
              </div>
            </div>
          )}

          <div className="sw-doc-page">
            {/* Subtle Notion Hover Action Bar above title when no cover shown */}
            {!coverUrl && (
              <div className="sw-doc-ghost-controls">
                <button
                  type="button"
                  className="sw-doc-ghost-btn"
                  disabled={uploading}
                  onClick={() => triggerImageUpload(null, 'replaceCover')}
                >
                  <Camera className="size-3.5" aria-hidden="true" />
                  <span>{uploading ? '处理中…' : '添加封面'}</span>
                </button>
              </div>
            )}

            {/* Giant Borderless Notion Page Title */}
            <div className="sw-doc-title-wrap">
              <AutoGrowBlockInput
                id="shopping_doc_title"
                inputRef={(el) => {
                  titleInputRef.current = el;
                }}
                value={draft.name}
                placeholder="无标题"
                className="sw-doc-title-input"
                ariaLabel="名称"
                ariaInvalid={nameErr}
                ariaDescribedBy={nameErr ? 'shopping_doc_title_err' : undefined}
                dataInvalid={nameErr}
                onChange={(val) => {
                  const singleLine = val.replace(/\r?\n/g, '');
                  setDraft((p) => ({ ...p, name: singleLine }));
                  if (nameErr) setNameErr(false);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const firstText = draft.blocks.find((b) => isTextualBlock(b));
                    if (firstText) focusBlock(firstText.id, true);
                  }
                }}
              />
              {nameErr && (
                <div id="shopping_doc_title_err" className="sw-doc-inline-err" role="alert">
                  请先填写名称
                </div>
              )}
            </div>

            {/* Clean Notion Property Rows (Collapsible into 1-line summary bar for long-form writing) */}
            {propsCollapsed ? (
              <button
                type="button"
                className="sw-doc-props-summary"
                aria-expanded={false}
                onClick={() => setPropsCollapsed(false)}
              >
                <div className="sw-doc-props-summary-tokens tabular-nums">
                  <span>
                    {isStay && staySpan
                      ? staySpan.nights > 0
                        ? `${staySpan.label} · ${staySpan.nightsLabel}`
                        : staySpan.label
                      : isTransport && transportSpan?.isCrossDay
                        ? `${transportSpan.label} · ${transportSpan.spanBadge}`
                        : selectedDayIdx >= 0
                          ? `Day ${selectedDayIdx + 1}`
                          : '待安排'}
                  </span>
                  {draft.coordsLocation && (
                    <>
                      <span className="sw-doc-props-summary-dot" aria-hidden="true" />
                      <span className="truncate max-w-[180px]">{draft.coordsLocation.name}</span>
                    </>
                  )}
                  {isStay ? (
                    <>
                      {draft.arrivalTime && (
                        <>
                          <span className="sw-doc-props-summary-dot" aria-hidden="true" />
                          <span className="sw-mono-inline">办理入住 {draft.arrivalTime}</span>
                        </>
                      )}
                      {draft.departureTime && (
                        <>
                          <span className="sw-doc-props-summary-dot" aria-hidden="true" />
                          <span className="sw-mono-inline">办理退房 {draft.departureTime}</span>
                        </>
                      )}
                      {!draft.arrivalTime && !draft.departureTime && draft.checkInTime && (
                        <>
                          <span className="sw-doc-props-summary-dot" aria-hidden="true" />
                          <span className="sw-mono-inline">最早 {draft.checkInTime}</span>
                        </>
                      )}
                    </>
                  ) : (
                    (draft.arrivalTime || draft.departureTime) && (
                      <>
                        <span className="sw-doc-props-summary-dot" aria-hidden="true" />
                        <span className="sw-mono-inline">
                          {draft.arrivalTime || '待定'}
                          {isTransport ? ' → ' : '–'}
                          {draft.departureTime || '待定'}
                        </span>
                      </>
                    )
                  )}
                  {openSummaryText && (
                    <>
                      <span className="sw-doc-props-summary-dot" aria-hidden="true" />
                      {isStay ? (
                        <span className="sw-mono-inline">{openSummaryText}</span>
                      ) : (
                        <OpenHoursCompactDisplay
                          openStart={draft.openStart}
                          openEnd={draft.openEnd}
                          openSlots={draft.openSlots}
                          category={itemCategory}
                        />
                      )}
                    </>
                  )}
                  {canHaveRating && draft.rating !== null && (
                    <>
                      <span className="sw-doc-props-summary-dot" aria-hidden="true" />
                      <RatingStampBadge rating={draft.rating} category={itemCategory} variant="compact" />
                    </>
                  )}
                  {canHavePerCapita && parseBudgetDraftNum(draft.perCapitaAmount) !== null && (
                    <>
                      <span className="sw-doc-props-summary-dot" aria-hidden="true" />
                      <PerCapitaBadge
                        perCapita={{
                          amount: parseBudgetDraftNum(draft.perCapitaAmount),
                          currency: draft.perCapitaCurrency,
                        }}
                      />
                    </>
                  )}
                  {draft.budgetAmount.trim() && (
                    <>
                      <span className="sw-doc-props-summary-dot" aria-hidden="true" />
                      <span className="sw-mono-inline">
                        {curObj.symbol}
                        {draft.budgetAmount.trim()}
                      </span>
                    </>
                  )}
                  {closedDayWarning && (
                    <span className="sw-closed-badge sw-closed-badge--sm">
                      <CalendarOff className="size-3 shrink-0" strokeWidth={2.1} aria-hidden="true" />
                      <span>{itemCategory === 'attraction' ? '当日闭馆' : '当日店休'}</span>
                    </span>
                  )}
                </div>
                <span className="sw-doc-props-toggle-hint">
                  <span>展开属性</span>
                  <ChevronDown className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                </span>
              </button>
            ) : (
            <div className="sw-doc-props" role="region" aria-label="基本属性">
              {/* Property 1: 日程日 / 入离日期 (multi-day range for stay) */}
              <div className="sw-doc-prop-row">
                <div className="sw-doc-prop-key">
                  <Calendar className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                  <span>{isStay ? '入离日期' : isTransport ? '行程日期' : '日程日'}</span>
                </div>
                <div className="sw-doc-prop-val">
                  <div className="sw-doc-prop-controls">
                    {isStay ? (
                      <StayRangePopover
                        mode="stay"
                        days={days}
                        startDate={startDate}
                        dayId={draft.dayId}
                        checkoutDayId={draft.checkoutDayId}
                        onChangeRange={(nextIn, nextOut) =>
                          setDraft((p) => {
                            const nextSpan = getStaySpanInfo(
                              { category: 'stay', dayId: nextIn, checkoutDayId: nextOut },
                              days,
                            );
                            const nextLen = Math.max(1, nextSpan?.nights ?? 0);
                            if (p.stayBudgetMode === 'nightly') {
                              const nextNightly = resizeNightlyDraftStrings(
                                p.stayNightlyAmounts,
                                nextLen,
                              );
                              const nextSum = computeNightlyBudgetTotal(
                                nextNightly.map(parseBudgetDraftNum),
                                nextLen,
                              );
                              return {
                                ...p,
                                dayId: nextIn,
                                checkoutDayId: nextOut,
                                stayNightlyAmounts: nextNightly,
                                budgetAmount: nextSum !== null ? String(nextSum) : '',
                              };
                            }
                            return {
                              ...p,
                              dayId: nextIn,
                              checkoutDayId: nextOut,
                            };
                          })
                        }
                      />
                    ) : isTransport ? (
                      <StayRangePopover
                        mode="transport"
                        days={days}
                        startDate={startDate}
                        dayId={draft.dayId}
                        checkoutDayId={draft.checkoutDayId}
                        onChangeRange={(nextDep, nextArr) =>
                          setDraft((p) => {
                            const nextSpan = getTransportSpanInfo(
                              { category: 'transport', dayId: nextDep, checkoutDayId: nextArr },
                              days,
                            );
                            const nextBase = {
                              ...p,
                              dayId: nextDep,
                              checkoutDayId: nextArr,
                            };
                            if (p.arrivalTime && p.departureTime) {
                              return computeLinkedTimes(nextBase, 'departure', {
                                originOffsetMin: isCrossTzTransport
                                  ? transportTz.originOffsetMin
                                  : null,
                                destOffsetMin: isCrossTzTransport
                                  ? transportTz.destOffsetMin
                                  : null,
                                allowOvernight: true,
                                explicitDayDiff: nextSpan?.dayDiff ?? null,
                              });
                            }
                            return nextBase;
                          })
                        }
                      />
                    ) : selectedDayIdx >= 0 ? (
                      <div className="sw-doc-day-token">
                        <DaySelectMenu
                          days={days}
                          startDate={startDate}
                          selectedDayId={draft.dayId}
                          onSelectDay={(dayId) => setDraft((p) => ({ ...p, dayId }))}
                          onClearDay={() => setDraft((p) => ({ ...p, dayId: null }))}
                          trigger={
                            <button
                              type="button"
                              className="sw-doc-day-token-main"
                              aria-label={`当前日程日：${selectedDayLabel}，点击切换日程日`}
                            >
                              <Calendar
                                className="size-3.5 shrink-0 text-foreground"
                                strokeWidth={1.7}
                                aria-hidden="true"
                              />
                              <span className="font-medium text-foreground tabular-nums">
                                Day {selectedDayIdx + 1}
                              </span>
                              {selectedDaySub && (
                                <>
                                  <span className="sw-doc-day-token-dot" aria-hidden="true">
                                    ·
                                  </span>
                                  <span className="min-w-0 truncate text-muted-foreground tabular-nums">
                                    {selectedDaySub}
                                  </span>
                                </>
                              )}
                              <ChevronDown
                                className="sw-day-pill-chevron size-3.5 shrink-0 text-muted-foreground"
                                aria-hidden="true"
                              />
                            </button>
                          }
                        />
                        <Tooltip content="清空日程日" openOnTap={false}>
                          <button
                            type="button"
                            className="sw-doc-day-token-clear"
                            aria-label="清空日程日"
                            onClick={() => setDraft((p) => ({ ...p, dayId: null }))}
                          >
                            <X className="size-3" strokeWidth={2.2} aria-hidden="true" />
                          </button>
                        </Tooltip>
                      </div>
                    ) : (
                      <DaySelectMenu
                        days={days}
                        startDate={startDate}
                        selectedDayId={null}
                        onSelectDay={(dayId) => setDraft((p) => ({ ...p, dayId }))}
                        onClearDay={() => setDraft((p) => ({ ...p, dayId: null }))}
                        trigger={
                          <button
                            type="button"
                            className="sw-doc-prop-trigger sw-doc-prop-trigger--empty"
                            aria-label="选择日程日"
                          >
                            <CalendarPlus
                              className="size-3.5 shrink-0 text-muted-foreground"
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                            <span>选择日程日</span>
                            <ChevronDown
                              className="sw-day-pill-chevron size-3.5 shrink-0 text-muted-foreground"
                              aria-hidden="true"
                            />
                          </button>
                        }
                      />
                    )}
                  </div>
                </div>
              </div>

              {/* Stay User-Planned Check-in & Check-out Slots (Day + Time) */}
              {isStay && (
                <>
                  <div className="sw-doc-prop-row">
                    <div className="sw-doc-prop-key">
                      <LogIn className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                      <span>办理入住</span>
                    </div>
                    <div className="sw-doc-prop-val">
                      <div className="sw-doc-prop-controls">
                        {checkInDayIdx >= 0 && (
                          <span className="sw-stay-day-badge tabular-nums">
                            Day {checkInDayIdx + 1}
                            {checkInDayDateShort ? ` · ${checkInDayDateShort}` : ''}
                          </span>
                        )}
                        {renderTimeTzField({
                          value: draft.arrivalTime,
                          placeholder: '选填时间',
                          ariaLabel: '选择计划办理入住时间',
                          clearAriaLabel: '清空办理入住时间',
                          onChange: (val) => setDraft((p) => ({ ...p, arrivalTime: val })),
                        })}
                        {checkInAdvisory && (
                          <FieldSignalBeacon
                            tone={checkInAdvisory.severity === 'info' ? 'info' : 'warn'}
                            icon={checkInAdvisory.severity === 'info' ? 'info' : 'clock'}
                            message={checkInAdvisory.detail}
                          />
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="sw-doc-prop-row">
                    <div className="sw-doc-prop-key">
                      <LogOut className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                      <span>办理退房</span>
                    </div>
                    <div className="sw-doc-prop-val">
                      <div className="sw-doc-prop-controls">
                        {checkOutDayIdx >= 0 && (
                          <span className="sw-stay-day-badge tabular-nums">
                            Day {checkOutDayIdx + 1}
                            {checkOutDayDateShort ? ` · ${checkOutDayDateShort}` : ''}
                          </span>
                        )}
                        {renderTimeTzField({
                          value: draft.departureTime,
                          placeholder: '选填时间',
                          ariaLabel: '选择计划办理退房时间',
                          clearAriaLabel: '清空办理退房时间',
                          onChange: (val) => setDraft((p) => ({ ...p, departureTime: val })),
                        })}
                        {checkOutAdvisory && (
                          <FieldSignalBeacon
                            tone="warn"
                            icon="clock"
                            message={checkOutAdvisory.detail}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* Property 2: 主地点 / 出发地 / 酒店位置 */}
              <div className="sw-doc-prop-row">
                <div className="sw-doc-prop-key">
                  <MapPin className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                  <span>{isTransport ? '出发地' : isStay ? '酒店位置' : '主地点'}</span>
                </div>
                <div className="sw-doc-prop-val">
                  {draft.coordsLocation ? (
                    <div className="sw-doc-loc-token">
                      <Tooltip
                        content={
                          <LocationTooltipContent
                            name={draft.coordsLocation.name}
                            address={draft.coordsLocation.address}
                          />
                        }
                        openOnTap={false}
                      >
                        <button
                          type="button"
                          className="sw-doc-loc-token-main"
                          onClick={openMainMapPicker}
                          aria-label={`更换${isTransport ? '出发地' : '主地点'} ${draft.coordsLocation.name}`}
                        >
                          <MapPin
                            className="size-3.5 shrink-0 text-muted-foreground"
                            strokeWidth={1.65}
                            aria-hidden="true"
                          />
                          <strong className="sw-doc-loc-name">{draft.coordsLocation.name}</strong>
                          {draft.coordsLocation.address && (
                            <>
                              <span className="sw-doc-day-token-dot" aria-hidden="true">
                                ·
                              </span>
                              <span className="sw-doc-loc-addr">{draft.coordsLocation.address}</span>
                            </>
                          )}
                        </button>
                      </Tooltip>
                      <Tooltip content={isTransport ? '清除出发地' : '清除主地点'} openOnTap={false}>
                        <button
                          type="button"
                          className="sw-doc-day-token-clear"
                          aria-label={isTransport ? '清除出发地' : '清除主地点'}
                          onClick={() => applyEndpointLocation('coordsLocation', null)}
                        >
                          <X className="size-3" strokeWidth={2.2} aria-hidden="true" />
                        </button>
                      </Tooltip>
                    </div>
                  ) : (
                    <div className="sw-doc-prop-controls">
                      <button
                        type="button"
                        className="sw-doc-prop-trigger sw-doc-prop-trigger--empty"
                        onClick={openMainMapPicker}
                      >
                        <MapPin
                          className="size-3.5 shrink-0 text-muted-foreground"
                          strokeWidth={1.6}
                          aria-hidden="true"
                        />
                        <span>在地图上选点</span>
                      </button>
                      {isScheduledUnlocated && (
                        <FieldSignalBeacon
                          tone="warn"
                          icon="pin"
                          message={
                            isStay
                              ? '已加入计划但尚未选定酒店位置，地图暂不落点'
                              : isTransport
                                ? '已加入计划但尚未选定出发地，地图暂不落点'
                                : '已加入计划但尚未选定主地点，地图暂不落点'
                          }
                        />
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Property 2b: 目的地 (Transport only) */}
              {isTransport && (
                <div className="sw-doc-prop-row">
                  <div className="sw-doc-prop-key">
                    <MapPin className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                    <span>目的地</span>
                  </div>
                  <div className="sw-doc-prop-val">
                    {draft.destLocation ? (
                      <div className="sw-doc-loc-token">
                        <Tooltip
                          content={
                            <LocationTooltipContent
                              name={draft.destLocation.name}
                              address={draft.destLocation.address}
                            />
                          }
                          openOnTap={false}
                        >
                          <button
                            type="button"
                            className="sw-doc-loc-token-main"
                            onClick={openDestMapPicker}
                            aria-label={`更换目的地 ${draft.destLocation.name}`}
                          >
                            <MapPin
                              className="size-3.5 shrink-0 text-muted-foreground"
                              strokeWidth={1.65}
                              aria-hidden="true"
                            />
                            <strong className="sw-doc-loc-name">{draft.destLocation.name}</strong>
                            {draft.destLocation.address && (
                              <>
                                <span className="sw-doc-day-token-dot" aria-hidden="true">
                                  ·
                                </span>
                                <span className="sw-doc-loc-addr">{draft.destLocation.address}</span>
                              </>
                            )}
                          </button>
                        </Tooltip>
                        <Tooltip content="清除目的地" openOnTap={false}>
                          <button
                            type="button"
                            className="sw-doc-day-token-clear"
                            aria-label="清除目的地"
                            onClick={() => applyEndpointLocation('destLocation', null)}
                          >
                            <X className="size-3" strokeWidth={2.2} aria-hidden="true" />
                          </button>
                        </Tooltip>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="sw-doc-prop-trigger sw-doc-prop-trigger--empty"
                        onClick={openDestMapPicker}
                      >
                        <MapPin
                          className="size-3.5 shrink-0 text-muted-foreground"
                          strokeWidth={1.6}
                          aria-hidden="true"
                        />
                        <span>在地图上选点</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Property 4: 计划时段 / 行程时段与耗时 (hidden for stay; stay uses 入住时间 / 退房时间) */}
              {!isStay && (
              <div ref={timeRowRef} className="sw-doc-prop-row">
                <div className="sw-doc-prop-key">
                  <Clock className="size-3.5" />
                  <span>{isTransport ? '行程时段' : '计划时段'}</span>
                </div>
                <div className="sw-doc-prop-val sw-doc-prop-stack">
                  <div className="sw-doc-prop-controls">
                    {isCrossTzTransport ? (
                      <div
                        className="sw-flight-time-card"
                        data-invalid={invalidTimeOrder ? 'true' : undefined}
                      >
                        <MinuteTimePickerPopup
                          value={draft.arrivalTime}
                          placeholder="出发"
                          ariaLabel="选择出发时间"
                          invalid={invalidTimeOrder}
                          timezoneHint={startTimeTzHint}
                          triggerVariant="endpoint"
                          endpointAlign="start"
                          endpointSub={
                            <>
                              {transportTz.originCity && (
                                <span className="sw-tz-city">{transportTz.originCity}</span>
                              )}
                              <span className="sw-tz-gmt">{transportTz.originGmt}</span>
                            </>
                          }
                          onConfirmComplete={() => setEndTimeOpenSeq((s) => s + 1)}
                          onChange={(val) =>
                            setDraft((prev) =>
                              computeLinkedTimes(
                                { ...prev, arrivalTime: val },
                                'arrival',
                                linkedTzOpts,
                              ),
                            )
                          }
                        />

                        <div className="sw-flight-bridge">
                          <span className="sw-flight-track-line" aria-hidden="true" />
                          <DurationPickerPopup
                            value={draft.suggestedDurationMin}
                            placeholder="耗时"
                            ariaLabel="设置行程耗时"
                            mode="transport"
                            variant="bridge"
                            onChange={(clean) =>
                              setDraft((prev) =>
                                computeLinkedTimes(
                                  { ...prev, suggestedDurationMin: clean },
                                  'duration',
                                  linkedTzOpts,
                                ),
                              )
                            }
                          />
                          <span className="sw-flight-track-tail" aria-hidden="true">
                            <span className="sw-flight-track-line" />
                            <ArrowRight className="sw-flight-track-arrow size-3" strokeWidth={1.8} />
                          </span>
                        </div>

                        <MinuteTimePickerPopup
                          value={draft.departureTime}
                          placeholder="抵达"
                          ariaLabel="选择抵达时间"
                          invalid={invalidTimeOrder}
                          timezoneHint={endTimeTzHint}
                          triggerVariant="endpoint"
                          endpointAlign="end"
                          externalOpenSeq={endTimeOpenSeq}
                          endpointBadge={
                            arrivalDayOffset > 0 ? (
                              <Tooltip
                                content={
                                  arrivalDayOffset === 1
                                    ? '次日抵达'
                                    : `+${arrivalDayOffset} 天抵达`
                                }
                                openOnTap={false}
                              >
                                <span className="sw-tz-day-offset tabular-nums">
                                  +{arrivalDayOffset}
                                </span>
                              </Tooltip>
                            ) : undefined
                          }
                          endpointSub={
                            <>
                              {transportTz.destCity && (
                                <span className="sw-tz-city">{transportTz.destCity}</span>
                              )}
                              <span className="sw-tz-gmt">{transportTz.destGmt}</span>
                            </>
                          }
                          onChange={(val) =>
                            setDraft((prev) =>
                              computeLinkedTimes(
                                { ...prev, departureTime: val },
                                'departure',
                                linkedTzOpts,
                              ),
                            )
                          }
                        />
                      </div>
                    ) : (
                      <>
                        <div
                          className="sw-time-range-card"
                          data-invalid={invalidTimeOrder ? 'true' : undefined}
                        >
                          <MinuteTimePickerPopup
                            value={draft.arrivalTime}
                            placeholder={isTransport ? '出发' : '到达'}
                            ariaLabel={isTransport ? '选择出发时间' : '选择到达时间'}
                            invalid={invalidTimeOrder}
                            timezoneHint={startTimeTzHint}
                            triggerVariant="segment"
                            onConfirmComplete={() => setEndTimeOpenSeq((s) => s + 1)}
                            onChange={(val) =>
                              setDraft((prev) =>
                                computeLinkedTimes(
                                  { ...prev, arrivalTime: val },
                                  'arrival',
                                  linkedTzOpts,
                                ),
                              )
                            }
                          />
                          <span className="sw-tr-sep" aria-hidden="true">
                            {isTransport ? '→' : '–'}
                          </span>
                          <MinuteTimePickerPopup
                            value={draft.departureTime}
                            placeholder={isTransport ? '抵达' : '离开'}
                            ariaLabel={isTransport ? '选择抵达时间' : '选择离开时间'}
                            invalid={invalidTimeOrder}
                            timezoneHint={endTimeTzHint}
                            triggerVariant="segment"
                            externalOpenSeq={endTimeOpenSeq}
                            endpointBadge={
                              arrivalDayOffset > 0 ? (
                                <Tooltip
                                  content={
                                    isTransport
                                      ? arrivalDayOffset === 1
                                        ? '次日抵达'
                                        : `+${arrivalDayOffset} 天抵达`
                                      : '次日离开'
                                  }
                                  openOnTap={false}
                                >
                                  <span className="sw-tz-day-offset tabular-nums">
                                    +{arrivalDayOffset}
                                  </span>
                                </Tooltip>
                              ) : undefined
                            }
                            onChange={(val) =>
                              setDraft((prev) =>
                                computeLinkedTimes(
                                  { ...prev, departureTime: val },
                                  'departure',
                                  linkedTzOpts,
                                ),
                              )
                            }
                          />
                          {singleLocTz && singleTzPickerHint && (
                            <span className="sw-tr-tz-cap tabular-nums">
                              {singleTzPickerHint.city && (
                                <span className="sw-tz-city">{singleTzPickerHint.city}</span>
                              )}
                              {singleTzPickerHint.gmt ? (
                                <span className="sw-tz-gmt">{singleTzPickerHint.gmt}</span>
                              ) : (
                                <span>{singleTzPickerHint.label}</span>
                              )}
                            </span>
                          )}
                        </div>

                        <DurationPickerPopup
                          value={draft.suggestedDurationMin}
                          placeholder={isTransport ? '耗时' : '停留'}
                          ariaLabel={isTransport ? '设置行程耗时' : '设置停留时长'}
                          mode={isTransport ? 'transport' : 'poi'}
                          variant="pill"
                          onChange={(clean) =>
                            setDraft((prev) =>
                              computeLinkedTimes(
                                { ...prev, suggestedDurationMin: clean },
                                'duration',
                                linkedTzOpts,
                              ),
                            )
                          }
                        />
                        {!invalidTimeOrder && businessHoursWarning && (
                          <FieldSignalBeacon
                            tone="warn"
                            icon="clock"
                            message={businessHoursWarning}
                          />
                        )}
                      </>
                    )}
                  </div>

                  {invalidTimeOrder && (
                    <div className="sw-doc-field-note" data-tone="error" role="alert">
                      <AlertCircle className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      <span>{isTransport ? '抵达时间不能与出发相同' : '离开时间不能与到达相同'}</span>
                    </div>
                  )}
                </div>
              </div>
              )}

              {/* Property 5: 营业时间 / 开放时间 / 接待时间 (hidden for transport) */}
              {!isTransport && (
                <div className="sw-doc-prop-row">
                  <div className="sw-doc-prop-key">
                    {itemCategory === 'attraction' ? (
                      <Landmark className="size-3.5" />
                    ) : itemCategory === 'food' ? (
                      <Utensils className="size-3.5" />
                    ) : isStay ? (
                      <BedDouble className="size-3.5" />
                    ) : (
                      <Store className="size-3.5" />
                    )}
                    <span>
                      {itemCategory === 'attraction'
                        ? '开放时间'
                        : isStay
                          ? '接待时间'
                          : '营业时间'}
                    </span>
                  </div>
                  <div className="sw-doc-prop-val sw-doc-prop-stack">
                    <OpenHoursQuickEditor
                      category={itemCategory}
                      openStart={draft.openStart}
                      openEnd={draft.openEnd}
                      openSlots={draft.openSlots}
                      closedDays={draft.closedDays}
                      scheduledDayOfWeek={scheduledDow}
                      timezoneHint={singleTzPickerHint}
                      layout="inline"
                      closedConflictSlot={
                        closedDayWarning ? (
                          <FieldSignalBeacon
                            tone="critical"
                            icon="closed"
                            message={closedDayWarning}
                          />
                        ) : null
                      }
                      onChange={({
                        openStart: nextStart,
                        openEnd: nextEnd,
                        openSlots: nextSlots,
                        closedDays: nextClosed,
                      }) =>
                        setDraft((p) => ({
                          ...p,
                          openStart: nextStart,
                          openEnd: nextEnd,
                          openSlots: nextSlots,
                          closedDays: nextClosed,
                        }))
                      }
                    />
                  </div>
                </div>
              )}

              {/* Hotel Policy Check-in & Check-out Rules (Time Only, each <= 4 chars) */}
              {isStay && (
                <>
                  <div className="sw-doc-prop-row">
                    <div className="sw-doc-prop-key">
                      <Clock className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                      <span>最早入住</span>
                    </div>
                    <div className="sw-doc-prop-val">
                      <div className="sw-doc-prop-controls">
                        {renderTimeTzField({
                          value: draft.checkInTime,
                          placeholder: '选填',
                          ariaLabel: '设置酒店最早入住时间',
                          clearAriaLabel: '清空最早入住时间',
                          onChange: (val) => setDraft((p) => ({ ...p, checkInTime: val })),
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="sw-doc-prop-row">
                    <div className="sw-doc-prop-key">
                      <Clock className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                      <span>最晚退房</span>
                    </div>
                    <div className="sw-doc-prop-val">
                      <div className="sw-doc-prop-controls">
                        {renderTimeTzField({
                          value: draft.checkOutTime,
                          placeholder: '选填',
                          ariaLabel: '设置酒店最晚退房时间',
                          clearAriaLabel: '清空最晚退房时间',
                          onChange: (val) => setDraft((p) => ({ ...p, checkOutTime: val })),
                        })}
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* Property 5b: 评分 (Stay & Food only) */}
              {canHaveRating && (
                <div className="sw-doc-prop-row">
                  <div className="sw-doc-prop-key">
                    <Star className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                    <span>评分</span>
                  </div>
                  <div className="sw-doc-prop-val">
                    <PlayfulRatingPicker
                      value={draft.rating}
                      category={itemCategory}
                      onChange={(next) => setDraft((p) => ({ ...p, rating: next }))}
                    />
                  </div>
                </div>
              )}

              {/* Property 5c: 备用地点 (Shopping & Food only — each backup has independent hours & optional rating) */}
              {canHaveBackups && (
                <div className="sw-doc-prop-row">
                  <div className="sw-doc-prop-key">
                    <MapPin className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                    <span>备用地点</span>
                  </div>
                  <div className="sw-doc-prop-val sw-doc-prop-stack">
                    {draft.backupLocations.length > 0 && (
                      <div className="sw-doc-backup-list" role="list" aria-label="备用地点列表">
                        {draft.backupLocations.map((bk, idx) => {
                          const isExpanded = expandedBackupId === bk.id;
                          const bkHoursSummary = formatLocationOpenSummary(
                            bk.openStart,
                            bk.openEnd,
                            itemCategory,
                            bk.openSlots,
                          );
                          const bkClosedShort = formatClosedDaysShort(bk.closedDays, itemCategory);
                          const hasCustomMeta = Boolean(
                            bkHoursSummary ||
                              bkClosedShort ||
                              (canHaveRating && normalizeRating(bk.rating) !== null),
                          );
                          const bkTzHint = buildTimePickerTimezoneHint(
                            resolveTimezoneFromCoords(bk.lat, bk.lng),
                            startDate,
                            false,
                          );

                          return (
                            <div
                              key={bk.id}
                              role="listitem"
                              className="sw-doc-backup-card"
                              data-expanded={isExpanded ? 'true' : undefined}
                            >
                              <div className="sw-doc-backup-card-head">
                                <span className="sw-bk-idx-tag tabular-nums">备{idx + 1}</span>
                                <Tooltip
                                  content={
                                    <LocationTooltipContent
                                      name={bk.name}
                                      address={bk.address}
                                    />
                                  }
                                  openOnTap={false}
                                >
                                  <button
                                    type="button"
                                    className="sw-doc-backup-card-name"
                                    onClick={() =>
                                      onRequestMapPick({
                                        title: `更换备用地点 ${idx + 1}`,
                                        initialQuery: bk.name,
                                        initialLoc: {
                                          name: bk.name,
                                          address: bk.address,
                                          lat: bk.lat,
                                          lng: bk.lng,
                                        },
                                        confirmLabel: '更新地点',
                                        onPicked: (loc) =>
                                          setDraft((p) => ({
                                            ...p,
                                            backupLocations: p.backupLocations.map((x) =>
                                              x.id === bk.id
                                                ? {
                                                    ...x,
                                                    name: loc.name,
                                                    address: loc.address,
                                                    lat: loc.lat,
                                                    lng: loc.lng,
                                                    provider: loc.provider,
                                                    placeId: loc.placeId,
                                                  }
                                                : x,
                                            ),
                                          })),
                                      })
                                    }
                                  >
                                    <span className="truncate">{bk.name}</span>
                                  </button>
                                </Tooltip>

                                <div className="sw-doc-backup-card-meta tabular-nums">
                                  {canHaveRating && normalizeRating(bk.rating) !== null && (
                                    <RatingStampBadge
                                      rating={bk.rating}
                                      category={itemCategory}
                                      variant="compact"
                                    />
                                  )}
                                  {bkHoursSummary && (
                                    <span className="sw-doc-backup-meta-chip">
                                      <OpenHoursCompactDisplay
                                        openStart={bk.openStart}
                                        openEnd={bk.openEnd}
                                        openSlots={bk.openSlots}
                                        category={itemCategory}
                                      />
                                    </span>
                                  )}
                                  {bkClosedShort && (
                                    <span className="sw-closed-micro-tag">{bkClosedShort}</span>
                                  )}
                                </div>

                                <div className="sw-doc-backup-card-actions">
                                  <button
                                    type="button"
                                    className="sw-doc-backup-cfg-btn"
                                    aria-expanded={isExpanded}
                                    data-configured={hasCustomMeta ? 'true' : undefined}
                                    title={canHaveRating ? '配置该备用地点的营业时间与评分' : '配置该备用地点的营业时间'}
                                    onClick={() =>
                                      setExpandedBackupId((curr) =>
                                        curr === bk.id ? null : bk.id,
                                      )
                                    }
                                  >
                                    <span>{isExpanded ? '收起' : '配置'}</span>
                                    <ChevronDown
                                      className="sw-doc-backup-cfg-chev size-3 shrink-0"
                                      strokeWidth={2}
                                      aria-hidden="true"
                                    />
                                  </button>
                                  <Tooltip content="移除备用地点" openOnTap={false}>
                                    <button
                                      type="button"
                                      className="sw-doc-backup-tag-rm"
                                      aria-label={`移除备用地点 ${bk.name}`}
                                      onClick={() => {
                                        if (expandedBackupId === bk.id) setExpandedBackupId(null);
                                        setDraft((p) => ({
                                          ...p,
                                          backupLocations: p.backupLocations.filter(
                                            (x) => x.id !== bk.id,
                                          ),
                                        }));
                                      }}
                                    >
                                      <X className="size-3.5" aria-hidden="true" />
                                    </button>
                                  </Tooltip>
                                </div>
                              </div>

                              {isExpanded && (
                                <div className="sw-doc-backup-card-body">
                                  <div className="sw-doc-backup-subrow">
                                    <span className="sw-doc-backup-subkey">营业时间</span>
                                    <div className="sw-doc-backup-subval">
                                      <OpenHoursQuickEditor
                                        category={itemCategory}
                                        openStart={bk.openStart || ''}
                                        openEnd={bk.openEnd || ''}
                                        openSlots={bk.openSlots}
                                        closedDays={bk.closedDays || []}
                                        scheduledDayOfWeek={scheduledDow}
                                        timezoneHint={bkTzHint}
                                        layout="inline"
                                        onChange={({
                                          openStart: ns,
                                          openEnd: ne,
                                          openSlots: nSlots,
                                          closedDays: nc,
                                        }) =>
                                          setDraft((p) => ({
                                            ...p,
                                            backupLocations: p.backupLocations.map((x) =>
                                              x.id === bk.id
                                                ? {
                                                    ...x,
                                                    openStart: ns,
                                                    openEnd: ne,
                                                    openSlots: nSlots,
                                                    closedDays: nc,
                                                  }
                                                : x,
                                            ),
                                          }))
                                        }
                                      />
                                    </div>
                                  </div>

                                  {canHaveRating && (
                                    <div className="sw-doc-backup-subrow">
                                      <span className="sw-doc-backup-subkey">评分</span>
                                      <div className="sw-doc-backup-subval">
                                        <PlayfulRatingPicker
                                          value={bk.rating}
                                          category={itemCategory}
                                          compact
                                          onChange={(nextRating) =>
                                            setDraft((p) => ({
                                              ...p,
                                              backupLocations: p.backupLocations.map((x) =>
                                                x.id === bk.id ? { ...x, rating: nextRating } : x,
                                              ),
                                            }))
                                          }
                                        />
                                      </div>
                                    </div>
                                  )}

                                  {draft.coordsLocation && (
                                    <div className="sw-doc-backup-promote-row">
                                      <button
                                        type="button"
                                        className="sw-doc-backup-promote-btn"
                                        onClick={() => handleSwapBackupInDrawer(bk.id)}
                                      >
                                        <span className="sw-doc-backup-promote-left">
                                          <span className="sw-doc-backup-promote-icon" aria-hidden="true">
                                            <ArrowUpDown className="size-3.5" strokeWidth={2} />
                                          </span>
                                          <span className="sw-doc-backup-promote-label">设为主地点</span>
                                        </span>
                                        <span className="sw-doc-backup-promote-right">
                                          <span className="sw-doc-backup-promote-hint">原主地点转入备选</span>
                                          <ArrowRight
                                            className="sw-doc-backup-promote-arrow size-3"
                                            strokeWidth={2}
                                            aria-hidden="true"
                                          />
                                        </span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div
                      className="sw-doc-backup-add-row"
                      data-has-items={draft.backupLocations.length > 0 ? 'true' : undefined}
                    >
                      <button
                        type="button"
                        className="sw-doc-prop-add-pill"
                        aria-label="添加备用地点"
                        onClick={() =>
                          onRequestMapPick({
                            title: '添加备用地点',
                            initialQuery: draft.name,
                            confirmLabel: '添加',
                            onPicked: (loc) =>
                              setDraft((p) => ({
                                ...p,
                                backupLocations: [
                                  ...p.backupLocations,
                                  {
                                    id: uid('bk'),
                                    name: loc.name,
                                    address: loc.address,
                                    lat: loc.lat,
                                    lng: loc.lng,
                                    provider: loc.provider,
                                    placeId: loc.placeId,
                                    openStart: '',
                                    openEnd: '',
                                    closedDays: [],
                                    ...(canHaveRating ? { rating: null } : {}),
                                  },
                                ],
                              })),
                          })
                        }
                      >
                        <Plus className="size-3.5" aria-hidden="true" />
                        <span>添加备用地点</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Property 5d: 人均 (Food & Attraction only — researched reference price, independent of planned budget) */}
              {canHavePerCapita && (
                <div className="sw-doc-prop-row">
                  <div className="sw-doc-prop-key">
                    <Users className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                    <span>人均</span>
                  </div>
                  <div className="sw-doc-prop-val">
                    <div className="sw-doc-budget-inline">
                      <DropdownMenu>
                        <DropdownMenuTrigger>
                          <button
                            type="button"
                            className="sw-doc-currency-trigger"
                            aria-label={`选择人均货币，当前 ${perCapitaCurObj.code}`}
                          >
                            <CurrencyIcon code={perCapitaCurObj.code} size={15} />
                            <span>{perCapitaCurObj.code}</span>
                            <ChevronDown
                              className="sw-day-pill-chevron size-3.5 text-muted-foreground"
                              aria-hidden="true"
                            />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="min-w-48">
                          <DropdownMenuRadioGroup
                            value={draft.perCapitaCurrency}
                            onValueChange={(val) =>
                              setDraft((p) => ({
                                ...p,
                                perCapitaCurrency: val as CurrencyCode,
                              }))
                            }
                          >
                            {CURRENCIES.map((c) => (
                              <DropdownMenuRadioItem
                                key={c.code}
                                value={c.code}
                                closeOnSelect
                                className="gap-2"
                              >
                                <CurrencyIcon code={c.code} size={15} />
                                <span className="flex flex-1 items-center justify-between gap-3">
                                  <span>{c.label}</span>
                                  <span className="sw-currency-sym text-foreground">
                                    {c.symbol}
                                  </span>
                                </span>
                              </DropdownMenuRadioItem>
                            ))}
                          </DropdownMenuRadioGroup>
                        </DropdownMenuContent>
                      </DropdownMenu>

                      <span
                        className="sw-doc-autosize-field"
                        data-empty={!draft.perCapitaAmount ? 'true' : undefined}
                      >
                        <span className="sw-doc-autosize-mirror tabular-nums" aria-hidden="true">
                          {draft.perCapitaAmount || '选填'}
                        </span>
                        <input
                          type="text"
                          inputMode="decimal"
                          maxLength={12}
                          className="sw-doc-budget-input sw-doc-budget-input--fit tabular-nums"
                          value={draft.perCapitaAmount}
                          placeholder="选填"
                          aria-label="人均消费金额（选填）"
                          onChange={(e) => {
                            const raw = e.target.value.replace(/[^\d.]/g, '');
                            const cleaned = raw.replace(/^(\d*(?:\.\d{0,2})?).*$/, '$1');
                            setDraft((p) => ({ ...p, perCapitaAmount: cleaned }));
                          }}
                          onBlur={() => {
                            const trimmed = draft.perCapitaAmount.trim();
                            if (trimmed === '.') {
                              setDraft((p) => ({ ...p, perCapitaAmount: '' }));
                            } else if (trimmed.endsWith('.')) {
                              setDraft((p) => ({
                                ...p,
                                perCapitaAmount: trimmed.slice(0, -1),
                              }));
                            }
                          }}
                        />
                      </span>
                      <span
                        className="sw-doc-budget-unit"
                        data-empty={!draft.perCapitaAmount.trim() ? 'true' : undefined}
                        aria-hidden="true"
                        onClick={(e) => {
                          const input = e.currentTarget.previousElementSibling?.querySelector('input');
                          input?.focus();
                        }}
                      >
                        / 人
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Property 6: 预计花费 */}
              <div className="sw-doc-prop-row">
                <div className="sw-doc-prop-key">
                  <Tag className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                  <span>预计花费</span>
                </div>
                <div className={`sw-doc-prop-val${isStay ? ' sw-doc-prop-stack' : ''}`}>
                  {isStay ? (
                    (() => {
                      const stayNights = staySpan?.nights ?? 0;
                      const effectiveLen = Math.max(1, stayNights);
                      const activeNightlyStrs = resizeNightlyDraftStrings(
                        draft.stayNightlyAmounts,
                        effectiveLen,
                      );
                      const nightlyNums = activeNightlyStrs.map(parseBudgetDraftNum);
                      const nightlySum = computeNightlyBudgetTotal(nightlyNums, effectiveLen);
                      const totalNum = parseBudgetDraftNum(draft.budgetAmount);
                      const perNightAvg =
                        totalNum !== null && stayNights >= 2
                          ? roundMoneyForCurrency(totalNum / stayNights, draft.budgetCurrency)
                          : null;
                      const firstNonEmptyNightStr =
                        activeNightlyStrs.find((s) => s.trim() !== '') ?? '';
                      const canFillAllNights =
                        draft.stayBudgetMode === 'nightly' &&
                        stayNights >= 2 &&
                        firstNonEmptyNightStr !== '' &&
                        activeNightlyStrs.some((s) => s.trim() !== firstNonEmptyNightStr);

                      const handleSwitchStayBudgetMode = (nextMode: StayBudgetMode) => {
                        setDraft((p) => {
                          if (p.stayBudgetMode === nextMode) return p;
                          if (nextMode === 'nightly') {
                            const curTotal = parseBudgetDraftNum(p.budgetAmount);
                            let nextArr: string[];
                            if (curTotal !== null) {
                              nextArr =
                                stayNights >= 1
                                  ? splitAmountEvenly(curTotal, stayNights, p.budgetCurrency).map(
                                      (v) => String(v),
                                    )
                                  : [String(curTotal)];
                            } else {
                              nextArr = Array.from({ length: effectiveLen }, () => '');
                            }
                            return {
                              ...p,
                              stayBudgetMode: 'nightly',
                              stayNightlyAmounts: nextArr,
                            };
                          }
                          const sum = computeNightlyBudgetTotal(
                            resizeNightlyDraftStrings(p.stayNightlyAmounts, effectiveLen).map(
                              parseBudgetDraftNum,
                            ),
                            effectiveLen,
                          );
                          return {
                            ...p,
                            stayBudgetMode: 'total',
                            budgetAmount: sum !== null ? String(sum) : '',
                          };
                        });
                      };

                      const updateNightStr = (nightIdx: number, cleaned: string) => {
                        setDraft((p) => {
                          const nextArr = resizeNightlyDraftStrings(
                            p.stayNightlyAmounts,
                            effectiveLen,
                          );
                          nextArr[nightIdx] = cleaned;
                          const nextSum = computeNightlyBudgetTotal(
                            nextArr.map(parseBudgetDraftNum),
                            effectiveLen,
                          );
                          return {
                            ...p,
                            stayNightlyAmounts: nextArr,
                            budgetAmount: nextSum !== null ? String(nextSum) : '',
                          };
                        });
                      };

                      return (
                        <div className="sw-stay-budget-stack">
                          <div className="sw-stay-budget-head">
                            <div className="sw-ohq-mode-seg" role="group" aria-label="住宿花费计价方式">
                              <button
                                type="button"
                                className="sw-ohq-mode-btn"
                                aria-pressed={draft.stayBudgetMode === 'total'}
                                onClick={() => handleSwitchStayBudgetMode('total')}
                              >
                                按总价
                              </button>
                              <button
                                type="button"
                                className="sw-ohq-mode-btn"
                                aria-pressed={draft.stayBudgetMode === 'nightly'}
                                onClick={() => handleSwitchStayBudgetMode('nightly')}
                              >
                                按每日
                              </button>
                            </div>

                            {draft.stayBudgetMode === 'total' ? (
                              <>
                                <div className="sw-doc-budget-inline">
                                  <DropdownMenu>
                                    <DropdownMenuTrigger>
                                      <button
                                        type="button"
                                        className="sw-doc-currency-trigger"
                                        aria-label={`选择货币，当前 ${curObj.code}`}
                                      >
                                        <CurrencyIcon code={curObj.code} size={15} />
                                        <span>{curObj.code}</span>
                                        <ChevronDown
                                          className="sw-day-pill-chevron size-3.5 text-muted-foreground"
                                          aria-hidden="true"
                                        />
                                      </button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="start" className="min-w-48">
                                      <DropdownMenuRadioGroup
                                        value={draft.budgetCurrency}
                                        onValueChange={(val) =>
                                          setDraft((p) => ({
                                            ...p,
                                            budgetCurrency: val as CurrencyCode,
                                          }))
                                        }
                                      >
                                        {CURRENCIES.map((c) => (
                                          <DropdownMenuRadioItem
                                            key={c.code}
                                            value={c.code}
                                            closeOnSelect
                                            className="gap-2"
                                          >
                                            <CurrencyIcon code={c.code} size={15} />
                                            <span className="flex flex-1 items-center justify-between gap-3">
                                              <span>{c.label}</span>
                                              <span className="sw-currency-sym text-foreground">
                                                {c.symbol}
                                              </span>
                                            </span>
                                          </DropdownMenuRadioItem>
                                        ))}
                                      </DropdownMenuRadioGroup>
                                    </DropdownMenuContent>
                                  </DropdownMenu>

                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    maxLength={12}
                                    className="sw-doc-budget-input tabular-nums"
                                    value={draft.budgetAmount}
                                    placeholder="输入总金额"
                                    aria-label="住宿预计总花费"
                                    onChange={(e) => {
                                      const raw = e.target.value.replace(/[^\d.]/g, '');
                                      const cleaned = raw.replace(/^(\d*(?:\.\d{0,2})?).*$/, '$1');
                                      setDraft((p) => ({ ...p, budgetAmount: cleaned }));
                                    }}
                                    onBlur={() => {
                                      const trimmed = draft.budgetAmount.trim();
                                      if (trimmed === '.') {
                                        setDraft((p) => ({ ...p, budgetAmount: '' }));
                                      } else if (trimmed.endsWith('.')) {
                                        setDraft((p) => ({
                                          ...p,
                                          budgetAmount: trimmed.slice(0, -1),
                                        }));
                                      }
                                    }}
                                  />
                                </div>

                                {perNightAvg !== null && (
                                  <span className="sw-stay-budget-avg-chip tabular-nums">
                                    均 {curObj.symbol}
                                    {formatCurrencyAmountNumber(perNightAvg)}/晚 · {stayNights} 晚
                                  </span>
                                )}
                              </>
                            ) : (
                              <>
                                <DropdownMenu>
                                  <DropdownMenuTrigger>
                                    <button
                                      type="button"
                                      className="sw-doc-currency-trigger sw-stay-budget-cur-pill"
                                      aria-label={`选择货币，当前 ${curObj.code}`}
                                    >
                                      <CurrencyIcon code={curObj.code} size={15} />
                                      <span>{curObj.code}</span>
                                      <ChevronDown
                                        className="sw-day-pill-chevron size-3.5 text-muted-foreground"
                                        aria-hidden="true"
                                      />
                                    </button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="start" className="min-w-48">
                                    <DropdownMenuRadioGroup
                                      value={draft.budgetCurrency}
                                      onValueChange={(val) =>
                                        setDraft((p) => ({
                                          ...p,
                                          budgetCurrency: val as CurrencyCode,
                                        }))
                                      }
                                    >
                                      {CURRENCIES.map((c) => (
                                        <DropdownMenuRadioItem
                                          key={c.code}
                                          value={c.code}
                                          closeOnSelect
                                          className="gap-2"
                                        >
                                          <CurrencyIcon code={c.code} size={15} />
                                          <span className="flex flex-1 items-center justify-between gap-3">
                                            <span>{c.label}</span>
                                            <span className="sw-currency-sym text-foreground">
                                              {c.symbol}
                                            </span>
                                          </span>
                                        </DropdownMenuRadioItem>
                                      ))}
                                    </DropdownMenuRadioGroup>
                                  </DropdownMenuContent>
                                </DropdownMenu>

                                {stayNights >= 1 ? (
                                  <>
                                    {nightlySum !== null && (
                                      <span className="sw-stay-budget-total-readout tabular-nums">
                                        合计 {curObj.symbol}
                                        {formatCurrencyAmountNumber(nightlySum)}
                                      </span>
                                    )}
                                    {canFillAllNights && (
                                      <button
                                        type="button"
                                        className="sw-ohq-clear-link"
                                        onClick={() => {
                                          setDraft((p) => {
                                            const filled = Array.from(
                                              { length: effectiveLen },
                                              () => firstNonEmptyNightStr,
                                            );
                                            const nextSum = computeNightlyBudgetTotal(
                                              filled.map(parseBudgetDraftNum),
                                              effectiveLen,
                                            );
                                            return {
                                              ...p,
                                              stayNightlyAmounts: filled,
                                              budgetAmount: nextSum !== null ? String(nextSum) : '',
                                            };
                                          });
                                        }}
                                      >
                                        同价填充
                                      </button>
                                    )}
                                  </>
                                ) : (
                                  <div className="sw-doc-budget-inline">
                                    <span className="sw-stay-nightly-sym" aria-hidden="true">
                                      {curObj.symbol}
                                    </span>
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      maxLength={12}
                                      className="sw-doc-budget-input tabular-nums"
                                      value={activeNightlyStrs[0] ?? ''}
                                      placeholder="每晚金额"
                                      aria-label="每晚房费"
                                      onChange={(e) => {
                                        const raw = e.target.value.replace(/[^\d.]/g, '');
                                        const cleaned = raw.replace(/^(\d*(?:\.\d{0,2})?).*$/, '$1');
                                        updateNightStr(0, cleaned);
                                      }}
                                      onBlur={() => {
                                        const t = (activeNightlyStrs[0] ?? '').trim();
                                        if (t === '.') updateNightStr(0, '');
                                        else if (t.endsWith('.')) updateNightStr(0, t.slice(0, -1));
                                      }}
                                    />
                                    <span className="sw-stay-nightly-unit">/ 晚</span>
                                  </div>
                                )}
                              </>
                            )}
                          </div>

                          {draft.stayBudgetMode === 'nightly' && stayNights >= 1 && staySpan && (
                            <div
                              className="sw-stay-nightly-list"
                              role="list"
                              aria-label="每日房费明细"
                            >
                              {Array.from({ length: stayNights }, (_, nightIdx) => {
                                const dayIdx = staySpan.checkInIdx + nightIdx;
                                const dateStr = formatDayDate(startDate, dayIdx);
                                const valStr = activeNightlyStrs[nightIdx] ?? '';
                                return (
                                  <div
                                    key={nightIdx}
                                    role="listitem"
                                    className="sw-stay-nightly-row tabular-nums"
                                  >
                                    <div className="sw-stay-nightly-day">
                                      <span className="sw-stay-nightly-day-label">
                                        Day {dayIdx + 1}
                                      </span>
                                      {dateStr && (
                                        <span className="sw-stay-nightly-date">{dateStr}</span>
                                      )}
                                      <span className="sw-stay-nightly-tag">
                                        第 {nightIdx + 1} 晚
                                      </span>
                                    </div>
                                    <div className="sw-stay-nightly-input-wrap">
                                      <span className="sw-stay-nightly-sym" aria-hidden="true">
                                        {curObj.symbol}
                                      </span>
                                      <input
                                        type="text"
                                        inputMode="decimal"
                                        maxLength={12}
                                        className="sw-stay-nightly-input tabular-nums"
                                        value={valStr}
                                        placeholder="输入房费"
                                        aria-label={`Day ${dayIdx + 1} 第 ${nightIdx + 1} 晚房费`}
                                        onChange={(e) => {
                                          const raw = e.target.value.replace(/[^\d.]/g, '');
                                          const cleaned = raw.replace(
                                            /^(\d*(?:\.\d{0,2})?).*$/,
                                            '$1',
                                          );
                                          updateNightStr(nightIdx, cleaned);
                                        }}
                                        onBlur={() => {
                                          const t = valStr.trim();
                                          if (t === '.') updateNightStr(nightIdx, '');
                                          else if (t.endsWith('.'))
                                            updateNightStr(nightIdx, t.slice(0, -1));
                                        }}
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    <div className="sw-doc-budget-inline">
                      <DropdownMenu>
                        <DropdownMenuTrigger>
                          <button
                            type="button"
                            className="sw-doc-currency-trigger"
                            aria-label={`选择货币，当前 ${curObj.code}`}
                          >
                            <CurrencyIcon code={curObj.code} size={15} />
                            <span>{curObj.code}</span>
                            <ChevronDown
                              className="sw-day-pill-chevron size-3.5 text-muted-foreground"
                              aria-hidden="true"
                            />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="min-w-48">
                          <DropdownMenuRadioGroup
                            value={draft.budgetCurrency}
                            onValueChange={(val) =>
                              setDraft((p) => ({ ...p, budgetCurrency: val as CurrencyCode }))
                            }
                          >
                            {CURRENCIES.map((c) => (
                              <DropdownMenuRadioItem
                                key={c.code}
                                value={c.code}
                                closeOnSelect
                                className="gap-2"
                              >
                                <CurrencyIcon code={c.code} size={15} />
                                <span className="flex flex-1 items-center justify-between gap-3">
                                  <span>{c.label}</span>
                                  <span className="sw-currency-sym text-foreground">{c.symbol}</span>
                                </span>
                              </DropdownMenuRadioItem>
                            ))}
                          </DropdownMenuRadioGroup>
                        </DropdownMenuContent>
                      </DropdownMenu>

                      <input
                        type="text"
                        inputMode="decimal"
                        maxLength={12}
                        className="sw-doc-budget-input tabular-nums"
                        value={draft.budgetAmount}
                        placeholder="输入金额"
                        aria-label="预计花费金额"
                        onChange={(e) => {
                          const raw = e.target.value.replace(/[^\d.]/g, '');
                          const cleaned = raw.replace(/^(\d*(?:\.\d{0,2})?).*$/, '$1');
                          setDraft((p) => ({ ...p, budgetAmount: cleaned }));
                        }}
                        onBlur={() => {
                          const trimmed = draft.budgetAmount.trim();
                          if (trimmed === '.') {
                            setDraft((p) => ({ ...p, budgetAmount: '' }));
                          } else if (trimmed.endsWith('.')) {
                            setDraft((p) => ({ ...p, budgetAmount: trimmed.slice(0, -1) }));
                          }
                        }}
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
            )}

            <div className="sw-doc-divider-row">
              <hr className="sw-doc-divider" />
              {!propsCollapsed && (
                <button
                  type="button"
                  className="sw-doc-props-collapse-btn"
                  onClick={() => setPropsCollapsed(true)}
                >
                  <ChevronUp className="size-3" strokeWidth={1.9} aria-hidden="true" />
                  <span>收起属性</span>
                </button>
              )}
            </div>

            {/* Unified Notion-Style Rich Block Canvas (备注 + 表格 + 图集合一) */}
            <div
              ref={editorRegionRef}
              className="sw-doc-editor"
              role="region"
              aria-label="笔记与图集编辑器"
            >
              {draft.blocks.map((block, idx) => {
                const isSlashOpen = slashMenu?.blockId === block.id;
                const isBlockMenuOpen = blockMenu?.blockId === block.id;
                const isSelected = selectedBlockIds.includes(block.id);
                const isBeingDragged = Boolean(blockDrag?.draggingIds.includes(block.id));
                const showDropTop = Boolean(blockDrag && blockDrag.dropIndex === idx);
                const showDropBottom = Boolean(
                  blockDrag &&
                    idx === draft.blocks.length - 1 &&
                    blockDrag.dropIndex === draft.blocks.length,
                );

                // Compute consecutive ordinal for numbered lists
                let numberedIndex = 1;
                if (block.type === 'numbered') {
                  for (let k = idx - 1; k >= 0; k--) {
                    if (draft.blocks[k].type === 'numbered') numberedIndex++;
                    else break;
                  }
                }

                const textBlockStyle: React.CSSProperties | undefined =
                  isTextualBlock(block) && (block.textColor || block.bgColor)
                    ? {
                        ...(block.textColor ? { color: block.textColor } : {}),
                        ...(block.bgColor ? { backgroundColor: block.bgColor } : {}),
                      }
                    : undefined;

                const isBlockTurnActive = (target: TurnIntoTarget): boolean => {
                  if (!isTextualBlock(block)) return false;
                  if (target.type === 'heading') {
                    return block.type === 'heading' && (block.level ?? 2) === target.level;
                  }
                  return block.type === target.type;
                };

                // Pre-group filtered slash commands when menu is open for this block
                const groupedSlash = isSlashOpen
                  ? (() => {
                      const groups: Array<{
                        group: SlashCommandItem['group'];
                        items: Array<{ cmd: SlashCommandItem; flatIdx: number }>;
                      }> = [];
                      let flatIdx = 0;
                      for (const cmd of filteredSlashCommands) {
                        let bucket = groups.find((g) => g.group === cmd.group);
                        if (!bucket) {
                          bucket = { group: cmd.group, items: [] };
                          groups.push(bucket);
                        }
                        bucket.items.push({ cmd, flatIdx });
                        flatIdx++;
                      }
                      return groups;
                    })()
                  : null;

                return (
                  <div
                    key={block.id}
                    ref={(el) => {
                      if (el) blockRowRefs.current.set(block.id, el);
                      else blockRowRefs.current.delete(block.id);
                    }}
                    className="sw-doc-block-row"
                    data-block-id={block.id}
                    data-type={block.type}
                    data-heading-level={block.type === 'heading' ? (block.level ?? 2) : undefined}
                    data-selected={isSelected ? 'true' : undefined}
                    data-dragging={isBeingDragged ? 'true' : undefined}
                  >
                    {showDropTop && (
                      <div className="sw-doc-drop-line" data-edge="top" aria-hidden="true" />
                    )}
                    {showDropBottom && (
                      <div className="sw-doc-drop-line" data-edge="bottom" aria-hidden="true" />
                    )}

                    {/* Left Notion '+' & '⋮⋮' Gutter Handles */}
                    <div className="sw-doc-block-gutter">
                      <Tooltip content="插入模块" openOnTap={false}>
                        <button
                          type="button"
                          data-slash-trigger={block.id}
                          className="sw-doc-gutter-add"
                          aria-label="在下方插入模块"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={() => {
                            setBlockMenu(null);
                            setSlashMenu((prev) =>
                              prev?.blockId === block.id && prev.mode === 'insertAfter'
                                ? null
                                : {
                                    blockId: block.id,
                                    mode: 'insertAfter',
                                    query: '',
                                    activeIndex: 0,
                                    placement: computeSlashPlacement(block.id),
                                  },
                            );
                          }}
                        >
                          <Plus className="size-3.5" aria-hidden="true" />
                        </button>
                      </Tooltip>
                      <Tooltip content="拖动排序 · 点击操作" openOnTap={false}>
                        <button
                          type="button"
                          data-block-handle={block.id}
                          className="sw-doc-gutter-drag"
                          aria-label="拖动调整顺序或打开块操作"
                          onPointerDown={(e) => handleBlockHandlePointerDown(block, e)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSlashMenu(null);
                              setBlockMenu((prev) =>
                                prev?.blockId === block.id
                                  ? null
                                  : {
                                      blockId: block.id,
                                      placement: computeSlashPlacement(block.id),
                                    },
                              );
                            }
                          }}
                        >
                          <GripVertical className="size-3.5" aria-hidden="true" />
                        </button>
                      </Tooltip>

                      {isBlockMenuOpen && (
                        <div
                          ref={blockMenuRef}
                          className="sw-doc-block-menu"
                          data-placement={blockMenu.placement}
                          role="menu"
                          aria-label="内容块操作"
                        >
                          {isTextualBlock(block) && (
                            <>
                              <div className="sw-doc-block-menu-sec">转换为</div>
                              <div className="sw-doc-block-turn-grid">
                                {BLOCK_TURN_QUICK.map((opt) => (
                                  <button
                                    key={opt.key}
                                    type="button"
                                    role="menuitem"
                                    className="sw-doc-block-turn-pill"
                                    data-active={isBlockTurnActive(opt.target) ? 'true' : undefined}
                                    onClick={() => {
                                      turnBlockInto(block.id, opt.target);
                                      setBlockMenu(null);
                                      focusBlock(block.id, true);
                                    }}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>

                              <div className="sw-doc-block-menu-sep" role="separator" />

                              <div className="sw-doc-block-menu-sec">文字颜色</div>
                              <div className="sw-doc-block-swatch-row">
                                {EDITOR_TEXT_COLORS.map((c) => {
                                  const active = (block.textColor || '') === c.value;
                                  return (
                                    <Tooltip key={c.id} content={c.label} openOnTap={false}>
                                      <button
                                        type="button"
                                        className="sw-doc-block-swatch"
                                        data-active={active ? 'true' : undefined}
                                        data-default={!c.value ? 'true' : undefined}
                                        aria-label={`整块文字色：${c.label}`}
                                        onClick={() => setBlockColor(block.id, 'textColor', c.value)}
                                      >
                                        <span
                                          className="sw-doc-block-swatch-letter"
                                          style={{ color: c.swatch }}
                                        >
                                          A
                                        </span>
                                      </button>
                                    </Tooltip>
                                  );
                                })}
                              </div>

                              <div className="sw-doc-block-menu-sec">块背景色</div>
                              <div className="sw-doc-block-swatch-row">
                                {EDITOR_BG_COLORS.map((c) => {
                                  const active = (block.bgColor || '') === c.value;
                                  return (
                                    <Tooltip key={c.id} content={c.label} openOnTap={false}>
                                      <button
                                        type="button"
                                        className="sw-doc-block-swatch sw-doc-block-swatch--bg"
                                        data-active={active ? 'true' : undefined}
                                        data-default={!c.value ? 'true' : undefined}
                                        aria-label={`整块背景色：${c.label}`}
                                        style={{
                                          backgroundColor: c.value || 'transparent',
                                          borderColor: c.value ? c.swatch : '#D4D4D8',
                                        }}
                                        onClick={() => setBlockColor(block.id, 'bgColor', c.value)}
                                      >
                                        {!c.value && <span className="sw-doc-swatch-slash" aria-hidden="true" />}
                                      </button>
                                    </Tooltip>
                                  );
                                })}
                              </div>

                              <div className="sw-doc-block-menu-sep" role="separator" />
                            </>
                          )}

                          <button
                            type="button"
                            role="menuitem"
                            className="sw-doc-block-menu-item"
                            onClick={() => {
                              duplicateBlock(idx);
                              setBlockMenu(null);
                            }}
                          >
                            <Copy className="size-3.5" aria-hidden="true" />
                            <span>复制一份</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="sw-doc-block-menu-item"
                            disabled={idx === 0}
                            onClick={() => {
                              moveBlock(idx, -1);
                              setBlockMenu(null);
                            }}
                          >
                            <ArrowUp className="size-3.5" aria-hidden="true" />
                            <span>上移</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="sw-doc-block-menu-item"
                            disabled={idx === draft.blocks.length - 1}
                            onClick={() => {
                              moveBlock(idx, 1);
                              setBlockMenu(null);
                            }}
                          >
                            <ArrowDown className="size-3.5" aria-hidden="true" />
                            <span>下移</span>
                          </button>
                          <div className="sw-doc-block-menu-sep" role="separator" />
                          <button
                            type="button"
                            role="menuitem"
                            className="sw-doc-block-menu-item sw-doc-block-menu-item--danger"
                            onClick={() =>
                              deleteBlocksByIds(
                                selectedBlockIds.includes(block.id)
                                  ? selectedBlockIds
                                  : [block.id],
                              )
                            }
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            <span>
                              {selectedBlockIds.includes(block.id) && selectedBlockIds.length > 1
                                ? `删除已选 ${selectedBlockIds.length} 项`
                                : '删除'}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Block Content */}
                    <div className="sw-doc-block-content">
                      {block.type === 'image' ? (
                        <figure className="sw-doc-img-block">
                          {resolveMediaSrc(block.imageId) && !failedImgIds[block.imageId] ? (
                            <>
                              <div className="sw-doc-img-frame">
                                <img
                                  src={resolveMediaSrc(block.imageId)}
                                  alt={block.caption || draft.name || '图片'}
                                  draggable={false}
                                  onError={() => handleMediaImgError(block.imageId)}
                                />
                                <div className="sw-doc-img-overlay">
                                  {effectiveCoverId !== block.imageId && (
                                    <button
                                      type="button"
                                      className="sw-doc-img-action-pill"
                                      onClick={() => {
                                        setDraft((p) => ({
                                          ...p,
                                          coverImageId: block.imageId,
                                          coverHidden: false,
                                        }));
                                        onNotify?.('已设为封面');
                                      }}
                                    >
                                      设为封面
                                    </button>
                                  )}
                                  <Tooltip content="移除图片" openOnTap={false}>
                                    <button
                                      type="button"
                                      className="sw-doc-img-action-pill sw-doc-img-rm"
                                      aria-label="移除图片"
                                      onClick={() => deleteBlocksByIds([block.id])}
                                    >
                                      <X className="size-3.5" aria-hidden="true" />
                                    </button>
                                  </Tooltip>
                                </div>
                              </div>
                              <input
                                type="text"
                                className="sw-doc-img-caption"
                                value={block.caption || ''}
                                placeholder="添加图片说明…"
                                aria-label="图片说明"
                                onFocus={() => {
                                  if (selectedBlockIdsRef.current.length > 0) setSelectedBlockIds([]);
                                }}
                                onChange={(e) =>
                                  setDraft((p) => ({
                                    ...p,
                                    blocks: p.blocks.map((b) =>
                                      b.id === block.id && b.type === 'image'
                                        ? { ...b, caption: e.target.value }
                                        : b,
                                    ),
                                  }))
                                }
                              />
                            </>
                          ) : (
                            <div className="sw-doc-img-missing">
                              <span className="sw-doc-img-missing-text">
                                <ImageOff className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                                <span>图片资源不可用或已丢失</span>
                              </span>
                              <button
                                type="button"
                                className="sw-doc-inline-chip-btn"
                                onClick={() => deleteBlocksByIds([block.id])}
                              >
                                移除图片块
                              </button>
                            </div>
                          )}
                        </figure>
                      ) : block.type === 'divider' ? (
                        <div className="sw-doc-divider-block" aria-label="分割线">
                          <hr className="sw-doc-divider-rule" />
                        </div>
                      ) : block.type === 'table' ? (
                        <NotionTableBlock
                          block={block}
                          onChange={(nextTable) =>
                            setDraft((p) => ({
                              ...p,
                              blocks: p.blocks.map((b) => (b.id === block.id ? nextTable : b)),
                            }))
                          }
                          onDelete={() => deleteBlocksByIds([block.id])}
                          onFocusBlock={() => {
                            setFocusedBlockId(block.id);
                            if (selectedBlockIdsRef.current.length > 0) setSelectedBlockIds([]);
                          }}
                        />
                      ) : block.type === 'callout' ? (
                        <div
                          className="sw-doc-callout-block"
                          data-has-bg={block.bgColor ? 'true' : undefined}
                          style={textBlockStyle}
                        >
                          <Tooltip content="点击切换图标" openOnTap={false}>
                            <button
                              type="button"
                              className="sw-doc-callout-icon-btn"
                              aria-label="切换提示框图标"
                              onClick={() => cycleCalloutIcon(block.id)}
                            >
                              {renderCalloutGlyph(block.icon)}
                            </button>
                          </Tooltip>
                          <RichEditableBlock
                            blockId={block.id}
                            text={block.text}
                            html={block.html}
                            placeholder="输入重点提示、退税门槛或排队建议…"
                            className="sw-doc-block-input sw-doc-callout-text"
                            ariaLabel="提示框内容"
                            preventParagraphInsert
                            inputRef={(el) => {
                              if (el) blockRefs.current.set(block.id, el);
                              else blockRefs.current.delete(block.id);
                            }}
                            onFocus={() => {
                              setFocusedBlockId(block.id);
                              if (selectedBlockIdsRef.current.length > 0) setSelectedBlockIds([]);
                            }}
                            onChange={(val) => handleTextBlockChange(block.id, val)}
                            onKeyDown={(e) => handleTextBlockKeyDown(block, idx, e)}
                          />
                        </div>
                      ) : block.type === 'quote' ? (
                        <div
                          className="sw-doc-text-surface"
                          data-has-bg={block.bgColor ? 'true' : undefined}
                          style={textBlockStyle}
                        >
                          <blockquote className="sw-doc-quote-block">
                            <RichEditableBlock
                              blockId={block.id}
                              text={block.text}
                              html={block.html}
                              placeholder="摘录攻略、口碑或门店提示…"
                              className="sw-doc-block-input sw-doc-quote-text"
                              ariaLabel="引用内容"
                              preventParagraphInsert
                              inputRef={(el) => {
                                if (el) blockRefs.current.set(block.id, el);
                                else blockRefs.current.delete(block.id);
                              }}
                              onFocus={() => {
                                setFocusedBlockId(block.id);
                                if (selectedBlockIdsRef.current.length > 0) setSelectedBlockIds([]);
                              }}
                              onChange={(val) => handleTextBlockChange(block.id, val)}
                              onKeyDown={(e) => handleTextBlockKeyDown(block, idx, e)}
                            />
                          </blockquote>
                        </div>
                      ) : block.type === 'todo' ? (
                        <div
                          className="sw-doc-text-surface"
                          data-has-bg={block.bgColor ? 'true' : undefined}
                          style={textBlockStyle}
                        >
                          <div
                            className="sw-doc-todo-line"
                            data-checked={block.checked ? 'true' : undefined}
                          >
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={block.checked}
                              aria-label="切换完成状态"
                              className="sw-doc-todo-box"
                              onClick={() =>
                                setDraft((p) => ({
                                  ...p,
                                  blocks: p.blocks.map((b) =>
                                    b.id === block.id && b.type === 'todo'
                                      ? { ...b, checked: !b.checked }
                                      : b,
                                  ),
                                }))
                              }
                            >
                              {block.checked && <Check className="size-3" strokeWidth={2.5} />}
                            </button>
                            <RichEditableBlock
                              blockId={block.id}
                              text={block.text}
                              html={block.html}
                              placeholder="待办采买项…"
                              className="sw-doc-block-input sw-doc-block-todo-text"
                              ariaLabel="待办项"
                              preventParagraphInsert
                              inputRef={(el) => {
                                if (el) blockRefs.current.set(block.id, el);
                                else blockRefs.current.delete(block.id);
                              }}
                              onFocus={() => {
                                setFocusedBlockId(block.id);
                                if (selectedBlockIdsRef.current.length > 0) setSelectedBlockIds([]);
                              }}
                              onChange={(val) => handleTextBlockChange(block.id, val)}
                              onKeyDown={(e) => handleTextBlockKeyDown(block, idx, e)}
                            />
                          </div>
                        </div>
                      ) : block.type === 'bullet' ? (
                        <div
                          className="sw-doc-text-surface"
                          data-has-bg={block.bgColor ? 'true' : undefined}
                          style={textBlockStyle}
                        >
                          <div className="sw-doc-bullet-line">
                            <span className="sw-doc-bullet-dot" aria-hidden="true" />
                            <RichEditableBlock
                              blockId={block.id}
                              text={block.text}
                              html={block.html}
                              placeholder="列表要点…"
                              className="sw-doc-block-input"
                              ariaLabel="列表项"
                              preventParagraphInsert
                              inputRef={(el) => {
                                if (el) blockRefs.current.set(block.id, el);
                                else blockRefs.current.delete(block.id);
                              }}
                              onFocus={() => {
                                setFocusedBlockId(block.id);
                                if (selectedBlockIdsRef.current.length > 0) setSelectedBlockIds([]);
                              }}
                              onChange={(val) => handleTextBlockChange(block.id, val)}
                              onKeyDown={(e) => handleTextBlockKeyDown(block, idx, e)}
                            />
                          </div>
                        </div>
                      ) : block.type === 'numbered' ? (
                        <div
                          className="sw-doc-text-surface"
                          data-has-bg={block.bgColor ? 'true' : undefined}
                          style={textBlockStyle}
                        >
                          <div className="sw-doc-numbered-line">
                            <span
                              className="sw-doc-numbered-idx tabular-nums"
                              aria-hidden="true"
                            >
                              {numberedIndex}.
                            </span>
                            <RichEditableBlock
                              blockId={block.id}
                              text={block.text}
                              html={block.html}
                              placeholder="有序条目…"
                              className="sw-doc-block-input"
                              ariaLabel="有序列表项"
                              preventParagraphInsert
                              inputRef={(el) => {
                                if (el) blockRefs.current.set(block.id, el);
                                else blockRefs.current.delete(block.id);
                              }}
                              onFocus={() => {
                                setFocusedBlockId(block.id);
                                if (selectedBlockIdsRef.current.length > 0) setSelectedBlockIds([]);
                              }}
                              onChange={(val) => handleTextBlockChange(block.id, val)}
                              onKeyDown={(e) => handleTextBlockKeyDown(block, idx, e)}
                            />
                          </div>
                        </div>
                      ) : block.type === 'heading' ? (
                        <div
                          className="sw-doc-text-surface"
                          data-has-bg={block.bgColor ? 'true' : undefined}
                          style={textBlockStyle}
                        >
                          <RichEditableBlock
                            blockId={block.id}
                            text={block.text}
                            html={block.html}
                            placeholder={getHeadingPlaceholder(block.level ?? 2)}
                            className={`sw-doc-block-input sw-doc-block-heading sw-doc-h${block.level ?? 2}`}
                            ariaLabel={getHeadingPlaceholder(block.level ?? 2)}
                            preventParagraphInsert
                            inputRef={(el) => {
                              if (el) blockRefs.current.set(block.id, el);
                              else blockRefs.current.delete(block.id);
                            }}
                            onFocus={() => {
                              setFocusedBlockId(block.id);
                              if (selectedBlockIdsRef.current.length > 0) setSelectedBlockIds([]);
                            }}
                            onChange={(val) => handleTextBlockChange(block.id, val)}
                            onKeyDown={(e) => handleTextBlockKeyDown(block, idx, e)}
                          />
                        </div>
                      ) : (
                        <div
                          className="sw-doc-text-surface"
                          data-has-bg={block.bgColor ? 'true' : undefined}
                          style={textBlockStyle}
                        >
                          <RichEditableBlock
                            blockId={block.id}
                            text={block.text}
                            html={block.html}
                            placeholder={
                              idx === 0 || focusedBlockId === block.id
                                ? '键入 / 插入标题、表格、提示框或图片；选中文字可加粗与改色…'
                                : ''
                            }
                            className="sw-doc-block-input"
                            ariaLabel="正文段落"
                            preventParagraphInsert
                            inputRef={(el) => {
                              if (el) blockRefs.current.set(block.id, el);
                              else blockRefs.current.delete(block.id);
                            }}
                            onFocus={() => {
                              setFocusedBlockId(block.id);
                              if (selectedBlockIdsRef.current.length > 0) setSelectedBlockIds([]);
                            }}
                            onChange={(val) => handleTextBlockChange(block.id, val)}
                            onKeyDown={(e) => handleTextBlockKeyDown(block, idx, e)}
                          />
                        </div>
                      )}

                      {/* Floating Categorized & Live-Filtered Slash Command Popover */}
                      {isSlashOpen && groupedSlash && (
                        <div
                          ref={slashMenuRef}
                          className="sw-doc-slash-menu"
                          data-placement={slashMenu.placement}
                          role="menu"
                          aria-label="插入内容块"
                        >
                          {slashMenu.query && (
                            <div className="sw-doc-slash-filter">
                              <span>筛选 “/{slashMenu.query}”</span>
                              <span className="tabular-nums">{filteredSlashCommands.length} 项</span>
                            </div>
                          )}
                          {groupedSlash.length === 0 ? (
                            <div className="sw-doc-slash-empty">未找到匹配的内容块</div>
                          ) : (
                            groupedSlash.map((sec) => (
                              <div key={sec.group} className="sw-doc-slash-group">
                                <div className="sw-doc-slash-head">{sec.group}</div>
                                {sec.items.map(({ cmd, flatIdx }) => (
                                  <button
                                    key={cmd.id}
                                    type="button"
                                    role="menuitem"
                                    className="sw-doc-slash-item"
                                    data-active={slashMenu.activeIndex === flatIdx ? 'true' : undefined}
                                    onMouseEnter={() =>
                                      setSlashMenu((prev) =>
                                        prev ? { ...prev, activeIndex: flatIdx } : null,
                                      )
                                    }
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => applySlashCommand(cmd.id)}
                                  >
                                    <span className="sw-doc-slash-badge">{cmd.badge}</span>
                                    <span className="sw-doc-slash-meta">
                                      <strong>{cmd.label}</strong>
                                      <span>{cmd.desc}</span>
                                    </span>
                                  </button>
                                ))}
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {uploading && (
                <div className="sw-doc-uploading-bar" role="status" aria-live="polite">
                  <span className="sw-lp-spinner sw-lp-spinner--dark" aria-hidden="true" />
                  <span>正在压缩并写入图片…</span>
                </div>
              )}

              <div
                className="sw-doc-blank-tail"
                onClick={() => {
                  if (suppressTailClickRef.current || selectedBlockIdsRef.current.length > 0) return;
                  const last = draft.blocks[draft.blocks.length - 1];
                  if (last && last.type === 'paragraph') {
                    focusBlock(last.id, true);
                  } else {
                    appendQuickBlock('paragraph');
                  }
                }}
              />
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              tabIndex={-1}
              onChange={(e) => {
                if (e.target.files?.length) handleFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {/* Floating Multi-Block Selection Action Bar */}
        {selectedBlockIds.length > 0 && !blockDrag && !marqueeBox && !blockMenu && (
          <div className="sw-doc-selection-bar" role="toolbar" aria-label="已选内容块操作">
            <span className="sw-doc-selection-count tabular-nums">
              已选 {selectedBlockIds.length} 个内容块
            </span>
            <span className="sw-doc-selection-sep" aria-hidden="true" />
            <button
              type="button"
              className="sw-doc-selection-del"
              onClick={() => deleteBlocksByIds(selectedBlockIds)}
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
              <span>删除</span>
              <kbd className="sw-doc-selection-kbd" aria-hidden="true">⌫</kbd>
            </button>
            <button
              type="button"
              className="sw-doc-selection-clear"
              aria-label="取消选择"
              onClick={() => setSelectedBlockIds([])}
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Floating Cursor Ghost While Dragging Blocks */}
        {blockDrag && (
          <div
            className="sw-doc-drag-ghost"
            style={{
              left: blockDrag.clientX + 14,
              top: blockDrag.clientY - 16,
            }}
            aria-hidden="true"
          >
            <GripVertical className="size-3.5 shrink-0 opacity-65" />
            <span className="truncate">{blockDrag.label}</span>
          </div>
        )}

        {/* Floating Right-Margin Document Outline Rail (Wide Screens, >= 2 Headings) */}
        {docHeadings.length >= 2 && (
          <nav className="sw-doc-toc-rail" aria-label="文档目录">
            <div className="sw-doc-toc-title">目录</div>
            <div className="sw-doc-toc-list">
              {docHeadings.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  className="sw-doc-toc-item"
                  data-active={(activeDocHeadingId ?? docHeadings[0]?.id) === h.id ? 'true' : undefined}
                  data-depth={h.level >= 3 ? 'sub' : undefined}
                  title={h.text}
                  onClick={() => scrollToDocHeading(h.id)}
                >
                  {h.text}
                </button>
              ))}
            </div>
          </nav>
        )}

        {/* Quiet Floating Word-Count & Back-to-Top Pill for Long Documents */}
        {showDocBackTop && selectedBlockIds.length === 0 && (
          <div className="sw-doc-scroll-pill tabular-nums">
            {docCharCount > 0 && (
              <span className="sw-doc-scroll-chars">{docCharCount} 字</span>
            )}
            <button
              type="button"
              className="sw-doc-scroll-top-btn"
              onClick={scrollDocToTop}
              aria-label="返回文档顶部"
            >
              <ArrowUp className="size-3.5" strokeWidth={2} aria-hidden="true" />
              <span>顶部</span>
            </button>
          </div>
        )}

        {/* Full-Viewport Drag Overlay (Direct Child of Modal Shell — Never Clipped by Scroll) */}
        {isDragging && (
          <div className="sw-doc-drop-overlay" aria-hidden="true">
            <div className="sw-doc-drop-pill">
              <Camera className="size-4" />
              <span>松手将图片插入文档</span>
            </div>
          </div>
        )}
      </div>

      {/* Floating Graphite Rich-Text Selection Bubble Toolbar (Viewport-fixed Portal Sibling) */}
      <RichTextBubbleToolbar
        containerRef={scrollContainerRef}
        disabled={Boolean(blockDrag || marqueeBox || slashMenu || blockMenu || hasSubModalOpen)}
        getBlockById={(id) => {
          const found = draft.blocks.find((b) => b.id === id);
          return found && isTextualBlock(found) ? found : null;
        }}
        onTurnInto={turnBlockInto}
      />
    </>,
    document.body,
  );
};
