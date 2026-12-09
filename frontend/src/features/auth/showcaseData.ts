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
