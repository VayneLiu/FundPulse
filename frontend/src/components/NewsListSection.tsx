import { useState } from 'react';
import { ChevronDown, ChevronUp, Clock, ExternalLink, Newspaper } from 'lucide-react';
import type { RelatedNewsItem } from '../types/fund';

interface NewsListSectionProps {
  items: RelatedNewsItem[];
  emptyText?: string;
  initialCount?: number;
}

function formatNewsTime(publishedAt: string, isToday: boolean): string {
  if (!publishedAt) return '';
  if (isToday && publishedAt.length >= 16) {
    return publishedAt.slice(11, 16);
  }
  return publishedAt.length >= 16 ? publishedAt.slice(5, 16) : publishedAt;
}

export function NewsListSection({
  items,
  emptyText = '暂未抓取到强相关的最新财经资讯',
  initialCount = 5,
}: NewsListSectionProps) {
  const [expanded, setExpanded] = useState(false);

  if (items.length === 0) {
    return (
      <div className="rounded-lg border border-slate-800/80 bg-slate-900/50 px-4 py-6 text-center text-xs text-slate-400">
        {emptyText}
      </div>
    );
  }

  const visibleItems = expanded ? items : items.slice(0, initialCount);
  const hasMore = items.length > initialCount;

  return (
    <div className="space-y-2">
      {visibleItems.map((news) => {
        const hasUrl = Boolean(news.url);
        const Wrapper = hasUrl ? 'a' : 'div';
        const linkProps = hasUrl
          ? {
              href: news.url,
              target: '_blank',
              rel: 'noopener noreferrer',
            }
          : {};

        return (
          <Wrapper
            key={news.id}
            {...linkProps}
            className={`group block rounded-lg border border-slate-800/80 bg-slate-900/50 p-3 transition-colors ${
              hasUrl ? 'cursor-pointer hover:border-sky-500/40 hover:bg-slate-800/45' : ''
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <h5 className="text-xs font-medium leading-snug text-slate-100 transition-colors group-hover:text-sky-300 sm:text-[13px]">
                {news.title}
              </h5>
              {hasUrl ? (
                <ExternalLink
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500 transition-colors group-hover:text-sky-400"
                  aria-hidden="true"
                />
              ) : null}
            </div>

            {news.summary && news.summary !== news.title ? (
              <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                {news.summary}
              </p>
            ) : null}

            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
              {news.is_today ? (
                <span className="rounded border border-red-500/35 bg-red-500/15 px-1.5 py-0.5 font-semibold text-red-300">
                  今日
                </span>
              ) : null}

              <span className="inline-flex items-center gap-1 font-mono-num text-slate-400">
                <Clock className="h-2.5 w-2.5" aria-hidden="true" />
                {formatNewsTime(news.published_at, news.is_today)}
              </span>

              {news.source ? (
                <span className="inline-flex items-center gap-1 text-slate-400">
                  <Newspaper className="h-2.5 w-2.5" aria-hidden="true" />
                  {news.source}
                </span>
              ) : null}

              {news.matched_tags.slice(0, 3).map((tag) => (
                <span
                  key={tag}
                  className="rounded border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 font-medium text-sky-300"
                >
                  {tag}
                </span>
              ))}
            </div>
          </Wrapper>
        );
      })}

      {hasMore ? (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-lg border border-slate-800 bg-slate-900/60 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800/70 hover:text-slate-100"
        >
          {expanded ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              收起部分资讯
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              展开全部 {items.length} 条相关新闻
            </>
          )}
        </button>
      ) : null}
    </div>
  );
}
