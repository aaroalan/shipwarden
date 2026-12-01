import { GitMerge } from 'lucide-react';
import type { MergeMethod } from '@shared/github';
import { MERGE_LABELS } from '../github/merge-state';
import { SplitSelectButton, type ControlSize } from './ui';

export { MERGE_LABELS };

/** The button text for each method. GitHub shows "Merge pull request" for a merge commit. */
const BUTTON_LABELS: Record<MergeMethod, string> = { merge: 'Merge pull request', squash: 'Squash and merge', rebase: 'Rebase and merge' };

const MERGE_DETAILS: Record<MergeMethod, string> = {
    merge: 'All commits from this branch go into the base branch with a merge commit.',
    squash: 'The commits from this branch become one commit in the base branch.',
    rebase: 'The commits from this branch go onto the base branch one by one, without a merge commit.'
};

interface Props {
    methods: MergeMethod[];
    method: MergeMethod;
    /** The text of the main button. Undefined shows the name of the method. */
    label?: string;
    disabled: boolean;
    /** The text that tells why the button is disabled. */
    title?: string;
    /** The height of the buttons. The default is "md". */
    size?: ControlSize;
    onSelect(method: MergeMethod): void;
    onRun(): void;
}

/** The merge button of a pull request. The arrow selects the merge method. */
export function MergeButton({ methods, method, label, disabled, title, size, onSelect, onRun }: Props) {
    return (
        <SplitSelectButton
            className="merge-split"
            options={methods.map(item => ({ value: item, label: MERGE_LABELS[item], detail: MERGE_DETAILS[item] }))}
            value={method}
            label={label ?? BUTTON_LABELS[method]}
            icon={<GitMerge size={14} strokeWidth={1.8} />}
            disabled={disabled}
            title={title}
            size={size}
            menuTitle="Select the merge method"
            onSelect={onSelect}
            onRun={onRun}
        />
    );
}
