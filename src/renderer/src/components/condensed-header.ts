import { useCallback, useEffect, useRef, useState } from 'react';

/** The scroll areas that do not change the header: the side lists, the code pane, and the text fields. */
const IGNORED = '.pr-side, .review-code-pane, textarea, input';

/**
 * The next state of the header after a vertical scroll of the content.
 * The header becomes compact after the content scrolls more than the height of the full header.
 * The header becomes full again only at the top of the content. This gap stops a loop between the two states.
 */
export function nextCondensed(condensed: boolean, scrollTop: number, headerHeight: number): boolean {
    if (condensed) return scrollTop >= 1;
    return scrollTop > headerHeight;
}

/**
 * Makes the header of a pull request compact while the user scrolls the content of a tab.
 * The header becomes full again at the top of the content, and when the key changes (a new tab or a new pull request).
 *
 * The header animates between the two states. While the compact header gets smaller, the scroll area gets taller. In
 * each frame, the hook decreases the scroll position by the height that the header lost. So the content does not move
 * on the screen, and the header seems to scroll away. When the header gets taller again, the content moves down.
 */
export function useCondensedHeader(key: string) {
    const [condensed, setCondensed] = useState(false);
    const condensedRef = useRef(false);
    condensedRef.current = condensed;
    /** The scroll area that made the header compact. It gets the height that the header loses. */
    const scroller = useRef<HTMLElement | undefined>(undefined);
    /** The last vertical position of each scroll area. A horizontal scroll does not change it. */
    const tops = useRef(new WeakMap<Element, number>());

    // biome-ignore lint/correctness/useExhaustiveDependencies: The key is the trigger. A new tab or a new pull request starts with the full header.
    useEffect(() => {
        scroller.current = undefined;
        condensedRef.current = false;
        setCondensed(false);
    }, [key]);

    /** The height of the header in the last frame. */
    const headerHeight = useRef(0);
    /** The ref of the header. A resize observer gets each change of its height, also during the animation, before the paint. */
    const headerRef = useCallback((element: HTMLElement | null) => {
        if (!element) return;
        headerHeight.current = element.offsetHeight;
        const observer = new ResizeObserver(() => {
            const height = element.offsetHeight;
            const lost = headerHeight.current - height;
            headerHeight.current = height;
            const target = scroller.current;
            if (lost > 0 && condensedRef.current && target?.isConnected) target.scrollTop = Math.max(1, target.scrollTop - lost);
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    const onScroll = useCallback((event: Event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement) || !target.closest('.pr-tab-body') || target.closest(IGNORED)) return;
        const top = target.scrollTop;
        const previous = tops.current.get(target);
        tops.current.set(target, top);
        if (previous === undefined ? top === 0 : previous === top) return;
        const next = nextCondensed(condensedRef.current, top, headerHeight.current);
        if (next === condensedRef.current) return;
        scroller.current = next ? target : undefined;
        condensedRef.current = next;
        setCondensed(next);
    }, []);

    /** The ref of the root of the page. Scroll events do not bubble, so the listener uses the capture phase. */
    const rootRef = useCallback(
        (element: HTMLElement | null) => {
            if (!element) return;
            element.addEventListener('scroll', onScroll, { capture: true, passive: true });
            return () => element.removeEventListener('scroll', onScroll, { capture: true });
        },
        [onScroll]
    );

    return { condensed, rootRef, headerRef };
}
