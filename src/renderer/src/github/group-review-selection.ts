import { useSyncExternalStore } from 'react';
import type { GroupReviewComment, PrGroup } from '@shared/pr-groups';

/**
 * The comments of a group review that the user did not select, for each group. The Review card and the rows of the
 * pull requests show the same comments, so they share this state. The state is for the view only. It is not saved.
 */
interface Entry {
    /** The time of the review that the IDs are for. A new review selects all comments again. */
    at?: number;
    ids: ReadonlySet<string>;
    /** True while the card sends or clears the review. The check boxes are then disabled. */
    busy: boolean;
}

let entries: ReadonlyMap<string, Entry> = new Map();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function snapshot(): ReadonlyMap<string, Entry> {
    return entries;
}

function put(groupId: string, entry: Entry): void {
    const next = new Map(entries);
    next.set(groupId, entry);
    entries = next;
    for (const listener of listeners) listener();
}

export interface GroupReviewSelection {
    comments: readonly GroupReviewComment[];
    selected: readonly GroupReviewComment[];
    isSelected(comment: GroupReviewComment): boolean;
    toggle(id: string, on: boolean): void;
    /** Selects all comments, or no comment. */
    setAll(on: boolean): void;
    /** Removes the comments with the IDs from the selection, for example after they went to the agents. */
    unselect(ids: readonly string[]): void;
    busy: boolean;
    setBusy(busy: boolean): void;
}

/** The selection of the comments of the saved review of a group. A sent comment starts unselected. */
export function useGroupReviewSelection(group: PrGroup): GroupReviewSelection {
    const all = useSyncExternalStore(subscribe, snapshot);
    const review = group.lastReview;
    const comments = review?.comments ?? [];
    const entry = all.get(group.id);
    const off = entry && entry.at === review?.at ? entry.ids : new Set(comments.filter(comment => comment.sentAt).map(comment => comment.id));
    const busy = entry?.busy ?? false;
    const isSelected = (comment: GroupReviewComment) => !off.has(comment.id);
    const setOff = (ids: ReadonlySet<string>) => put(group.id, { at: review?.at, ids, busy: entries.get(group.id)?.busy ?? false });
    return {
        comments,
        selected: comments.filter(isSelected),
        isSelected,
        toggle: (id, on) => {
            const next = new Set(off);
            if (on) next.delete(id);
            else next.add(id);
            setOff(next);
        },
        setAll: on => setOff(on ? new Set() : new Set(comments.map(comment => comment.id))),
        unselect: ids => setOff(new Set([...off, ...ids])),
        busy,
        setBusy: value => {
            const current = entries.get(group.id);
            put(group.id, { at: current?.at, ids: current?.ids ?? new Set(), busy: value });
        }
    };
}
