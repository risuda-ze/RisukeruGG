import Link from 'next/link';
import { buttonVariants } from '@/components/ui/Button';
import { cn } from '@/lib/utils/cn';

const VIEWS = [
  { key: 'gantt', label: 'ガント', href: '/gantt' },
  { key: 'list', label: '一覧', href: '/gantt/list' },
] as const;

/** 「ガント」「一覧」の切り替え。今いる画面に aria-current を付ける */
export function GanttViewTabs({ current }: { current: 'gantt' | 'list' }) {
  return (
    <nav aria-label="表示の切り替え" className="flex shrink-0 gap-1">
      {VIEWS.map((v) => (
        <Link
          key={v.key}
          href={v.href}
          aria-current={v.key === current ? 'page' : undefined}
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'sm' }),
            // 今いる画面は枠線と面で示す
            v.key === current ? 'bg-surface-2' : 'border-transparent'
          )}
        >
          {v.label}
        </Link>
      ))}
    </nav>
  );
}
