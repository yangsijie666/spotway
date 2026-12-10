import type { GuideCategory } from "@/domain/types";

export interface ShowcaseStop {
  id: string;
  indexLabel: string;
  time: string;
  name: string;
  area: string;
  category: GuideCategory;
  meta: string;
  coordsLabel: string;
  /** SVG route pin coordinate on 440x202 canvas */
  x: number;
  y: number;
  /** Straight-line distance to next stop */
  nextDistance?: string;
}

export type OAuthErrorIconKind = "mail" | "cancel" | "shield" | "alert" | "wifi";

export interface OAuthErrorNotice {
  title: string;
  description: string;
  icon: OAuthErrorIconKind;
}

export type BootstrapErrorKind = "network" | "service" | "request";

export interface BootstrapErrorState {
  kind: BootstrapErrorKind;
  notice: OAuthErrorNotice;
  subtitle: string;
}

export const BOOTSTRAP_ERROR_STATES: Record<
  BootstrapErrorKind,
  BootstrapErrorState
> = {
  network: {
    kind: "network",
    notice: {
      icon: "wifi",
      title: "网络连接异常",
      description: "未能获取账号状态",
    },
    subtitle: "请检查网络连接后重试加载你的行程数据。",
  },
  service: {
    kind: "service",
    notice: {
      icon: "alert",
      title: "服务暂时不可用",
      description: "未能获取账号状态，请稍后重试",
    },
    subtitle: "服务响应暂时异常，请稍后重试加载你的行程数据。",
  },
  request: {
    kind: "request",
    notice: {
      icon: "alert",
      title: "请求异常",
      description: "未能获取账号状态，请稍后重试",
    },
    subtitle: "当前请求未能完成，请稍后重试加载你的行程数据。",
  },
};

export const OAUTH_ERROR_NOTICES: Record<string, OAuthErrorNotice> = {
  oauth_verified_email_required: {
    title: "需要已验证邮箱",
    description: "请先完成邮箱验证后再登录",
    icon: "mail",
  },
  oauth_denied: {
    title: "已取消登录授权",
    description: "可重新选择登录方式",
    icon: "cancel",
  },
  oauth_state_invalid: {
    title: "登录状态已失效",
    description: "请重新发起登录",
    icon: "shield",
  },
  oauth_upstream_failed: {
    title: "登录服务暂不可用",
    description: "第三方平台响应异常，请稍后重试",
    icon: "alert",
  },
};

const FALLBACK_OAUTH_ERROR_NOTICE: OAuthErrorNotice = {
  title: "登录未完成",
  description: "请尝试重新登录",
  icon: "alert",
};

export function resolveOAuthErrorNotice(
  errorKey: string | null | undefined,
): OAuthErrorNotice | null {
  const normalized = errorKey?.trim();
  if (!normalized) {
    return null;
  }
  return OAUTH_ERROR_NOTICES[normalized] ?? FALLBACK_OAUTH_ERROR_NOTICE;
}

export const OAUTH_ERROR_COPY: Record<string, string> = {
  oauth_verified_email_required:
    "当前账号缺少已验证邮箱，请先完成邮箱验证后再登录",
  oauth_state_invalid: "登录状态校验失败，请重新尝试登录",
  oauth_upstream_failed: "第三方登录服务暂时不可用，请稍后重试",
  oauth_denied: "已取消本次登录授权",
};

export const SHOWCASE_TRIP = {
  title: "京都秋日行",
  dayLabel: "Day 1",
  dayTheme: "东山漫步",
  dateLabel: "10/24 周六",
  stops: [
    {
      id: "stop_kiyomizu",
      indexLabel: "01",
      time: "09:00",
      name: "清水寺",
      area: "东山区清水一丁目",
      category: "attraction" as GuideCategory,
      meta: "06:00–18:00",
      coordsLabel: "34.9949°N · 135.7850°E",
      x: 78,
      y: 146,
      nextDistance: "1.8 km",
    },
    {
      id: "stop_ramen",
      indexLabel: "02",
      time: "12:15",
      name: "京都拉面小路",
      area: "下京区京都站 10F",
      category: "food" as GuideCategory,
      meta: "★ 4.5 · 人均 ¥1,800",
      coordsLabel: "34.9858°N · 135.7588°E",
      x: 186,
      y: 72,
      nextDistance: "2.1 km",
    },
    {
      id: "stop_hotel",
      indexLabel: "03",
      time: "15:00",
      name: "京都四季酒店",
      area: "东山区妙法院前侧町",
      category: "stay" as GuideCategory,
      meta: "入住 15:00 · 连住 2 晚",
      coordsLabel: "34.9912°N · 135.7742°E",
      x: 288,
      y: 132,
      nextDistance: "1.4 km",
    },
    {
      id: "stop_kawaramachi",
      indexLabel: "04",
      time: "19:30",
      name: "四条河原町",
      area: "中京区河原町通",
      category: "shopping" as GuideCategory,
      meta: "10:00–21:00",
      coordsLabel: "35.0037°N · 135.7688°E",
      x: 372,
      y: 66,
    },
  ] satisfies ShowcaseStop[],
};
