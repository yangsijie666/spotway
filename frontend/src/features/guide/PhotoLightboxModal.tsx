"use client";

import React, { useMemo } from 'react';
import {
  FullscreenImageViewer,
  type FullscreenViewerImage,
  type ViewerMode,
} from '@/components/motion/image-viewer';
import { spotwayApi } from '@/lib/api';

export type { ViewerMode };

export interface LightboxState {
  title: string;
  urls: string[];
  mediaIds?: Array<string | undefined>;
  captions?: Array<string | undefined>;
  coverFlags?: boolean[];
  index: number;
  initialMode?: ViewerMode;
}

interface Props {
  state: LightboxState | null;
  onChangeIndex: (nextIdx: number) => void;
  onClose: () => void;
}

export const PhotoLightboxModal: React.FC<Props> = ({ state, onChangeIndex, onClose }) => {
  const title = state?.title ?? '';
  const urls = state?.urls;
  const mediaIds = state?.mediaIds;
  const captions = state?.captions;
  const coverFlags = state?.coverFlags;

  const images = useMemo<FullscreenViewerImage[]>(() => {
    if (!urls || urls.length === 0) return [];
    return urls.map((src, idx) => {
      const mediaId = mediaIds?.[idx];
      return {
        id: mediaId ? `${idx}_${mediaId}` : `${idx}_${src.slice(0, 28)}`,
        src,
        fallbackSrc: mediaId ? spotwayApi.getMediaFallbackUrl(mediaId) : undefined,
        alt: `${title} 图片 ${idx + 1}`,
        caption: captions?.[idx]?.trim() || undefined,
        isCover: Boolean(coverFlags?.[idx]),
      };
    });
  }, [title, urls, mediaIds, captions, coverFlags]);

  return (
    <FullscreenImageViewer
      open={Boolean(state && images.length > 0)}
      title={state?.title ?? ''}
      images={images}
      index={state?.index ?? 0}
      initialMode={state?.initialMode ?? 'single'}
      onChangeIndex={onChangeIndex}
      onClose={onClose}
    />
  );
};
