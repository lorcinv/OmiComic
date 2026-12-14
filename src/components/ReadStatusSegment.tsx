import { t } from '../i18n';
import type { ReadStatusFilter } from '../library/readProgress';

const OPTIONS: readonly { value: ReadStatusFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'read', label: '只看已读' },
  { value: 'unread', label: '隐藏已读' },
];

export default function ReadStatusSegment({
  value,
  onChange,
  compact = false,
}: {
  value: ReadStatusFilter;
  onChange: (next: ReadStatusFilter) => void;
  compact?: boolean;
}) {
  const index = Math.max(0, OPTIONS.findIndex(option => option.value === value));
  return (
    <div
      className={`read-status-segment ${compact ? 'is-compact' : ''}`}
      role="radiogroup"
      aria-label={t('阅读状态')}
    >
      <span
        className="read-status-segment-thumb"
        aria-hidden="true"
        style={{ transform: `translateX(${index * 100}%)` }}
      />
      {OPTIONS.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={`read-status-segment-btn ${active ? 'is-active' : ''}`}
            onClick={() => onChange(option.value)}
          >
            {t(option.label)}
          </button>
        );
      })}
    </div>
  );
}
