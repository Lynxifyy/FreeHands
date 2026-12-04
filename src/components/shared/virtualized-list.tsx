import React from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

interface VirtualizedListProps<T> {
  items: readonly T[];
  /** Scroll container that owns the viewport. */
  scrollRef: React.RefObject<HTMLElement | null>;
  getItemKey: (item: T, index: number) => React.Key;
  estimateSize: (item: T, index: number) => number;
  renderItem: (item: T, index: number) => React.ReactNode;
  /** Render every item until the list is long enough to be worth windowing. */
  minItems?: number;
  overscan?: number;
  gap?: number;
}

/**
 * Window a list inside an existing scroll container.
 *
 * Virtualization is disabled until the container has a measurable height.
 * That keeps SSR, jsdom and zero-height mounts rendering the complete list,
 * where scroll geometry is unavailable and windowing would hide content.
 */
export function VirtualizedList<T>({
  items,
  scrollRef,
  getItemKey,
  estimateSize,
  renderItem,
  minItems = 30,
  overscan = 6,
  gap = 0,
}: VirtualizedListProps<T>) {
  const [enabled, setEnabled] = React.useState(false);
  const [scrollMargin, setScrollMargin] = React.useState(0);
  const listRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const scrollElement = scrollRef.current;
    if (!scrollElement) return undefined;

    const update = () => {
      setEnabled(
        items.length >= minItems &&
          scrollElement.clientHeight > 0 &&
          scrollElement.scrollHeight > 0,
      );
    };
    update();

    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(update);
    observer.observe(scrollElement);
    return () => observer.disconnect();
  }, [items.length, minItems, scrollRef]);

  React.useLayoutEffect(() => {
    const listElement = listRef.current;
    const scrollElement = scrollRef.current;
    if (!enabled || !listElement || !scrollElement) return;
    const offset =
      listElement.getBoundingClientRect().top -
      scrollElement.getBoundingClientRect().top +
      scrollElement.scrollTop;
    setScrollMargin((current) => (current === offset ? current : offset));
  }, [enabled, items.length, scrollRef]);

  const virtualizer = useVirtualizer({
    count: enabled ? items.length : 0,
    getScrollElement: () => scrollRef.current,
    getItemKey: (index) => getItemKey(items[index], index),
    estimateSize: (index) => estimateSize(items[index], index),
    overscan,
    gap,
    scrollMargin,
  });

  if (!enabled) {
    return <>{items.map((item, index) => renderItem(item, index))}</>;
  }

  return (
    <div
      ref={listRef}
      style={{
        height: virtualizer.getTotalSize(),
        flexShrink: 0,
        position: "relative",
        width: "100%",
      }}
    >
      {virtualizer.getVirtualItems().map((virtualItem) => (
        <div
          key={virtualItem.key}
          data-index={virtualItem.index}
          ref={virtualizer.measureElement}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            transform: `translateY(${virtualItem.start - scrollMargin}px)`,
          }}
        >
          {renderItem(items[virtualItem.index], virtualItem.index)}
        </div>
      ))}
    </div>
  );
}
