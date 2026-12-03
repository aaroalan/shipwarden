import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Bot, ChevronRight, LoaderCircle, Pencil, Trash2 } from 'lucide-react';
import { repoLabel, type RepoRef } from '@shared/github';
import { formatAgo, pluralize } from '@shared/format';
import { commentPlace, prKey, type GroupReviewComment, type PrGroup } from '@shared/pr-groups';
import { pullRequestQuery } from '../github/review-store';
import { useDefaultReviewStrictness } from '../github/review-strictness';
import { useGroupReviewSelection } from '../github/group-review-selection';
import { cancelGroupReview, clearGroupReview, editGroupReviewComment, runGroupReview, sendGroupReviewComments, useGroupRun } from '../github/pr-group-store';
import { errorText } from '../util';
import { confirmDialog } from './ConfirmDialog';
import { Markdown } from './Markdown';
import { STRICTNESS_MENU_TITLE, strictnessMenuItems, strictnessTitle } from './review-strictness-menu';
import { Button, Card, CardBody, CardHeader, Checkbox, Chip, IconButton, SplitButton, TextArea } from './ui';

export const GROUP_REVIEW_TITLE = 'The agent reads all pull requests of the group together. It does not change files and posts nothing.';
const CLEAR_GROUP_REVIEW_TITLE =
    'Remove the review: its summary and all its comments. The agent comments that wait in the review of each pull request also go. Your own comments stay.';

interface Props {
    group: PrGroup;
    onOpenPullRequest(repo: RepoRef, number: number): void;
    /**
     * True shows "Review with agent" and the progress of the review in the card. The page of the group has them in its
     * header, so it gives false.
     */
    withRun?: boolean;
    /**
     * The pull requests, by `inlineKey`, that show their part of the review in their own row on the page. The card
     * does not show these parts again.
     */
    inlineKeys?: ReadonlySet<string>;
}

/** Returns the key of a pull request for `inlineKeys`. The case of the repository name does not matter. */
export function inlineKey(pr: { repo: RepoRef; number: number }): string {
    return prKey(pr).toLowerCase();
}

/**
 * The saved review of a PR group: the summary of the group, and the summary and the comments of each pull request in one
 * list. The user selects comments and sends them to the agents of their pull requests. Each agent gets only the
 * comments of its pull request. The group file keeps the review, so it shows again after the page closes.
 */
export function GroupReviewCard({ group, onOpenPullRequest, withRun = false, inlineKeys }: Props) {
    const review = group.lastReview;
    const run = useGroupRun(group.id);
    const running = run.status === 'running';
    // The rows of the pull requests share the selection, so a check box in a row and the "All" box agree.
    const selection = useGroupReviewSelection(group);
    const { comments, selected, isSelected, busy } = selection;
    const [push, setPush] = useState(true);
    const [sending, setSending] = useState(false);
    const [result, setResult] = useState<{ text: string; failed: boolean }>();
    const [error, setError] = useState<string>();

    const all = comments.length > 0 && selected.length === comments.length;
    const sentCount = comments.filter(comment => comment.sentAt).length;
    const inlineCount = inlineKeys ? comments.filter(comment => inlineKeys.has(comment.key.toLowerCase())).length : 0;

    const send = async () => {
        setSending(true);
        selection.setBusy(true);
        setError(undefined);
        setResult(undefined);
        try {
            const { results, sent } = await sendGroupReviewComments(
                group.id,
                selected.map(comment => comment.id),
                push
            );
            const failed = results.filter(item => item.error);
            const agents = results.length - failed.length;
            const parts = [`${pluralize(agents, 'agent')} got ${pluralize(sent.length, 'comment')}.`];
            for (const item of failed) parts.push(`${item.key}: ${item.error}`);
            setResult({ text: parts.join(' '), failed: failed.length > 0 });
            // The sent comments become unselected. The comments that did not go stay selected for a new try.
            selection.unselect(sent);
        } catch (err) {
            setError(errorText(err));
        } finally {
            setSending(false);
            selection.setBusy(false);
        }
    };

    const clear = async () => {
        const ok = await confirmDialog({
            title: 'Clear the group review?',
            message:
                'The summary and all comments of the review go. The agent comments that wait in the review of each pull request also go. Your own comments stay.',
            confirmLabel: 'Clear',
            danger: true
        });
        if (!ok) return;
        selection.setBusy(true);
        setError(undefined);
        setResult(undefined);
        try {
            await clearGroupReview(group.id);
        } catch (err) {
            setError(errorText(err));
        } finally {
            selection.setBusy(false);
        }
    };

    if (!review && !withRun) return null;

    return (
        <Card as="section" className="group-review">
            <CardHeader
                title="Review"
                count={review?.comments ? comments.length : undefined}
                description={
                    review
                        ? [review.agent || 'The agent', formatAgo(new Date(review.at).toISOString()), sentCount > 0 && `${sentCount} sent to the agents`]
                              .filter(Boolean)
                              .join(' · ')
                        : `An agent reads the pull requests of the PR group "${group.name}" together. Its comments show here.`
                }
                actions={
                    <>
                        {review && !running && (
                            <Button variant="link-danger" title={CLEAR_GROUP_REVIEW_TITLE} disabled={busy} onClick={() => void clear()}>
                                Clear review
                            </Button>
                        )}
                        {withRun && <RunButton group={group} disabled={running || busy} />}
                    </>
                }
            />
            <CardBody className="group-review-body">
                {withRun && running && (
                    <div className="agent-review-status running" role="status">
                        <LoaderCircle size={13} className="spin" />
                        <span>
                            {run.stage === 'load'
                                ? 'Loading the pull requests…'
                                : `The agent is reading ${pluralize(group.pullRequests.length, 'pull request')}. This can take a few minutes. You can leave this page.`}
                        </span>
                        <Button variant="link" onClick={() => cancelGroupReview(group.id)}>
                            Cancel
                        </Button>
                    </div>
                )}
                {withRun && run.status === 'error' && <div className="form-error">The group review failed: {run.error}</div>}
                {review && (
                    <>
                        {review.summary ? (
                            <Markdown className="group-review-summary" text={review.summary} />
                        ) : (
                            <p className="flow-field-note">The agent wrote no summary.</p>
                        )}
                        {inlineCount > 0 && (
                            <p className="flow-field-note">
                                The comments of each pull request show under its row above. Select them there, and send them here.
                            </p>
                        )}
                        {review.comments ? (
                            <PullRequestSections
                                group={group}
                                comments={comments}
                                summaries={review.summaries ?? {}}
                                inlineKeys={inlineKeys}
                                isSelected={isSelected}
                                disabled={busy}
                                onToggle={selection.toggle}
                                onOpenPullRequest={onOpenPullRequest}
                            />
                        ) : (
                            <p className="flow-field-note">
                                An older version of ShipWarden made this review. It did not keep the comments. Review the group again to see them here.
                            </p>
                        )}
                    </>
                )}
                {error && <div className="form-error">{error}</div>}
                {result && !error && (
                    <div className={result.failed ? 'form-error' : 'flow-field-note'} role="status">
                        {result.text}
                    </div>
                )}
                {comments.length > 0 && (
                    <div className="group-review-tools">
                        <Checkbox checked={all} indeterminate={!all && selected.length > 0} disabled={busy} label="All" onChange={selection.setAll} />
                        <span className="group-review-spacer" />
                        <Checkbox
                            checked={push}
                            onChange={setPush}
                            disabled={busy}
                            label="Commit and push"
                            title="The agents commit their changes and push the branch, so that the pull requests get the changes."
                        />
                        <Button
                            variant="primary"
                            icon={<Bot size={14} />}
                            disabled={busy || selected.length === 0}
                            title="The agent in the worktree of each pull request gets the selected comments of its pull request. A pull request without a worktree gets a new worktree."
                            onClick={() => void send()}
                        >
                            {sending ? 'Sending…' : selected.length > 0 ? `Send ${selected.length} to agents` : 'Send to agents'}
                        </Button>
                    </div>
                )}
            </CardBody>
        </Card>
    );
}

/** "Review with agent", with the menu of the strictness levels. */
function RunButton({ group, disabled }: { group: PrGroup; disabled: boolean }) {
    const strictness = useDefaultReviewStrictness(group.pullRequests.map(item => item.repo));
    const off = disabled || group.pullRequests.length === 0;
    return (
        <SplitButton
            size="sm"
            icon={<Bot size={14} strokeWidth={1.6} />}
            label={group.lastReview ? 'Review again' : 'Review with agent'}
            disabled={off}
            title={strictnessTitle(GROUP_REVIEW_TITLE, strictness)}
            onClick={() => void runGroupReview(group.id)}
            menuTitle={STRICTNESS_MENU_TITLE}
            items={strictnessMenuItems(strictness, level => void runGroupReview(group.id, level), off)}
        />
    );
}

interface SectionsProps {
    group: PrGroup;
    comments: readonly GroupReviewComment[];
    summaries: Record<string, string>;
    inlineKeys?: ReadonlySet<string>;
    isSelected(comment: GroupReviewComment): boolean;
    disabled: boolean;
    onToggle(id: string, on: boolean): void;
    onOpenPullRequest(repo: RepoRef, number: number): void;
}

/** One part for each pull request with a summary or comments, in the order of the group. */
function PullRequestSections({ group, comments, summaries, inlineKeys, isSelected, disabled, onToggle, onOpenPullRequest }: SectionsProps) {
    // The list of the group loads the same queries. This adds no request.
    const loaded = useQueries({ queries: group.pullRequests.map(pr => pullRequestQuery(pr.repo, pr.number)) });
    const sections = group.pullRequests.flatMap((pr, index) => {
        const key = prKey(pr);
        if (inlineKeys?.has(key.toLowerCase())) return [];
        const own = comments.filter(comment => comment.key === key);
        const summary = summaries[key];
        return own.length > 0 || summary ? [{ pr, key, own, summary, title: loaded[index]?.data?.title ?? pr.title ?? '' }] : [];
    });
    // A comment of a pull request that left the group stays visible, so the user can still read it.
    const keys = new Set(group.pullRequests.map(prKey));
    const orphans = comments.filter(comment => !keys.has(comment.key));
    if (sections.length === 0 && orphans.length === 0) {
        const found = comments.length > 0 || Object.keys(summaries).length > 0;
        return found ? null : <p className="flow-field-note">The agent found no problem.</p>;
    }
    return (
        <div className="group-review-sections">
            {sections.map(({ pr, key, own, summary, title }) => (
                <section key={key} className="group-review-pr">
                    <div className="group-review-pr-head">
                        <button type="button" className="group-review-pr-open" onClick={() => onOpenPullRequest(pr.repo, pr.number)}>
                            <span className="group-review-pr-repo">
                                {repoLabel(pr.repo)} <span className="review-pr-number">#{pr.number}</span>
                            </span>
                            <span className="group-review-pr-title">{title}</span>
                        </button>
                        <span className="group-review-pr-count">{own.length > 0 ? pluralize(own.length, 'comment') : 'No comments'}</span>
                    </div>
                    {summary && <Markdown className="group-review-pr-summary" text={summary} />}
                    {own.length > 0 && (
                        <ul className="group-review-comments">
                            {own.map(comment => (
                                <CommentRow
                                    key={comment.id}
                                    groupId={group.id}
                                    comment={comment}
                                    selected={isSelected(comment)}
                                    disabled={disabled}
                                    onToggle={on => onToggle(comment.id, on)}
                                />
                            ))}
                        </ul>
                    )}
                </section>
            ))}
            {orphans.length > 0 && (
                <section className="group-review-pr">
                    <div className="group-review-pr-head">
                        <span className="group-review-pr-title">Pull requests that are not in the group now</span>
                    </div>
                    <ul className="group-review-comments">
                        {orphans.map(comment => (
                            <li key={comment.id} className="group-review-comment">
                                <div className="group-review-comment-main">
                                    <span className="group-review-place">
                                        {comment.key} · {commentPlace(comment)}
                                    </span>
                                    <Markdown className="group-review-comment-body" text={comment.body} />
                                </div>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </div>
    );
}

/**
 * One comment: the check box, the place, the line of code, and the text. The user can change the text or remove the
 * comment. The agent comment that waits in the review of the pull request changes in the same way.
 */
function CommentRow({
    groupId,
    comment,
    selected,
    disabled,
    onToggle
}: {
    groupId: string;
    comment: GroupReviewComment;
    selected: boolean;
    disabled: boolean;
    onToggle(on: boolean): void;
}) {
    const [draft, setDraft] = useState<string>();
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string>();
    const editing = draft !== undefined;
    const place = commentPlace(comment);

    const save = async () => {
        if (draft === undefined || !draft.trim()) return;
        setSaving(true);
        setError(undefined);
        try {
            await editGroupReviewComment(groupId, comment.id, draft);
            setDraft(undefined);
        } catch (err) {
            setError(errorText(err));
        } finally {
            setSaving(false);
        }
    };

    const remove = async () => {
        const ok = await confirmDialog({
            title: 'Remove the comment?',
            message: `The comment on ${place} goes from the review. The agent comment that waits in the review of its pull request also goes.`,
            confirmLabel: 'Remove',
            danger: true
        });
        if (!ok) return;
        setError(undefined);
        try {
            await editGroupReviewComment(groupId, comment.id, undefined);
        } catch (err) {
            setError(errorText(err));
        }
    };

    return (
        <li className={`group-review-comment${selected ? ' selected' : ''}`}>
            <Checkbox checked={selected} disabled={disabled || editing} aria-label={`Select the comment on ${place}`} onChange={onToggle} />
            <div className="group-review-comment-main">
                <div className="group-review-comment-head">
                    <span className="group-review-place" title={comment.side === 'LEFT' ? 'A removed line' : undefined}>
                        {place}
                    </span>
                    {comment.sentAt && (
                        <Chip tone="neutral" title={`Sent to the agent ${formatAgo(new Date(comment.sentAt).toISOString())}`}>
                            Sent
                        </Chip>
                    )}
                    {comment.editedAt && (
                        <span className="group-review-edited" title={`You changed the text ${formatAgo(new Date(comment.editedAt).toISOString())}`}>
                            Edited
                        </span>
                    )}
                    {!editing && (
                        <span className="group-review-comment-tools">
                            <IconButton
                                size="sm"
                                icon={<Pencil size={14} />}
                                label="Edit the comment"
                                disabled={disabled}
                                onClick={() => setDraft(comment.body)}
                            />
                            <IconButton
                                size="sm"
                                tone="danger"
                                icon={<Trash2 size={14} />}
                                label="Remove the comment"
                                disabled={disabled}
                                onClick={() => void remove()}
                            />
                        </span>
                    )}
                </div>
                {comment.lineText?.trim() && (
                    <pre className={`group-review-line${comment.side === 'LEFT' ? ' removed' : ''}`}>
                        <span className="group-review-line-number">{comment.line}</span>
                        <code>{comment.lineText}</code>
                    </pre>
                )}
                {editing ? (
                    <>
                        <TextArea
                            autoFocus
                            rows={Math.min(12, Math.max(3, draft.split('\n').length + 1))}
                            value={draft}
                            aria-label={`The text of the comment on ${place}`}
                            disabled={saving}
                            onChange={event => setDraft(event.target.value)}
                            onKeyDown={event => {
                                if (event.key === 'Escape') setDraft(undefined);
                                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void save();
                                event.stopPropagation();
                            }}
                        />
                        <div className="group-review-edit-tools">
                            <Button size="sm" variant="ghost" disabled={saving} onClick={() => setDraft(undefined)}>
                                Cancel
                            </Button>
                            <Button size="sm" variant="primary" title="Save (⌘↩)" disabled={saving || !draft.trim()} onClick={() => void save()}>
                                {saving ? 'Saving…' : 'Save'}
                            </Button>
                        </div>
                    </>
                ) : (
                    <Markdown className="group-review-comment-body" text={comment.body} />
                )}
                {error && <div className="field-error">{error}</div>}
            </div>
        </li>
    );
}

/**
 * The part of the saved group review for one pull request, under its row on the plan page or the group page: the
 * summary and the comments of the pull request. A click on the head opens or closes the part. It starts open when a
 * comment did not go to the agent. The check boxes share the selection of the Review card.
 */
export function PullRequestFeedback({ group, pr }: { group: PrGroup; pr: { repo: RepoRef; number: number } }) {
    const selection = useGroupReviewSelection(group);
    const key = inlineKey(pr);
    const review = group.lastReview;
    const own = selection.comments.filter(comment => comment.key.toLowerCase() === key);
    const summary = review?.summaries && Object.entries(review.summaries).find(([item]) => item.toLowerCase() === key)?.[1];
    const unsent = own.filter(comment => !comment.sentAt).length;
    // The choice of the user wins. Without it, the part is open when the pull request has a comment that did not go.
    const [choice, setChoice] = useState<{ at?: number; open: boolean }>();
    const open = choice && choice.at === review?.at ? choice.open : unsent > 0;
    if (!review || (own.length === 0 && !summary)) return null;
    const sent = own.length - unsent;
    const head = [own.length > 0 ? pluralize(own.length, 'comment') : 'No comments', sent > 0 && `${sent} sent`].filter(Boolean).join(' · ');
    return (
        <div className="pr-feedback">
            <button type="button" className="pr-feedback-toggle" aria-expanded={open} onClick={() => setChoice({ at: review.at, open: !open })}>
                <ChevronRight size={13} strokeWidth={1.8} className={`section-chevron${open ? ' open' : ''}`} />
                <span className="pr-feedback-label">Group review</span>
                <span>{head}</span>
            </button>
            {open && (
                <div className="pr-feedback-body">
                    {summary && <Markdown className="group-review-pr-summary" text={summary} />}
                    {own.length > 0 && (
                        <ul className="group-review-comments">
                            {own.map(comment => (
                                <CommentRow
                                    key={comment.id}
                                    groupId={group.id}
                                    comment={comment}
                                    selected={selection.isSelected(comment)}
                                    disabled={selection.busy}
                                    onToggle={on => selection.toggle(comment.id, on)}
                                />
                            ))}
                        </ul>
                    )}
                </div>
            )}
        </div>
    );
}
