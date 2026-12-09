"use client";

import React from 'react';

interface BeEmptyStateProps {
  title: string;
  description?: string;
  illustration?: () => React.ReactNode;
  action?: React.ReactNode;
}

export const BeEmptyState: React.FC<BeEmptyStateProps> = ({
  title,
  description,
  illustration,
  action,
}) => {
  return (
    <div className="sw-empty">
      {illustration && <div className="sw-empty-art">{illustration()}</div>}
      <h2 className="sw-empty-title">{title}</h2>
      {description && <p className="sw-empty-desc">{description}</p>}
      {action && <div className="sw-empty-action">{action}</div>}
    </div>
  );
};
