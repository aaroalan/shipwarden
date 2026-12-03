import { useMemo, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Bot, LoaderCircle } from 'lucide-react';
import { repoLabel, type RepoRef } from '@shared/github';
import { formatAgo, pluralize } from '@shared/format';
import { commentPlace, prKey, type GroupReviewComment, type PrGroup } from '@shared/pr-groups';
import { pullRequestQuery } from '../github/review-store';
import { useDefaultReviewStrictness } from '../github/review-strictness';
import { cancelGroupReview, clearGroupReview, runGroupReview, sendGroupReviewComments, useGroupRun } from '../github/pr-group-store';
import { errorText } from '../util';
import { confirmDialog } from './ConfirmDialog';
import { Markdown } from './Markdown';
import { STRICTNESS_MENU_TITLE, strictnessMenuItems, strictnessTitle } from './review-strictness-menu';
import { Button, Card, CardBody, CardHeader, Checkbox, Chip, SplitButton } from './ui';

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
}

/**
 * The saved review of a PR group: the summary of the group, and the summary and the comments of each pull request in one
 * list. The user selects comments and sends them to the agents of their pull requests. Each agent gets only the
 * comments of its pull request. The group file keeps the review, so it shows again after the page closes.
 */
export function GroupReviewCard({ group, onOpenPullRequest, withRun = false }: Props) {
    const review = group.lastReview;
    const run = useGroupRun(group.id);
    const running = run.status === 'running';
    const comments = useMemo(() => review?.comments ?? [], [review]);
    // The comments that the user did not select. A sent comment starts unselected, a new review selects all again.
    const [unselected, setUnselected] = useState<{ at?: number; ids: ReadonlySet<string> }>({ ids: new Set() });
    const [push, setPush] = useState(true);
    const [sending, setSending] = useState(false);
    const [clearing, setClearing] = useState(false);
    const [result, setResult] = useState<{ text: string; failed: boolean }>();
    const [error, setError] = useState<string>();

    const off = unselected.at === review?.at ? unselected.ids : new Set(comments.filter(comment => comment.sentAt).map(comment => comment.id));
    const isSelected = (comment: GroupReviewComment) => !off.has(comment.id);
    const selected = comments.filter(isSelected);
    const all = comments.length > 0 && selected.length === comments.length;
    const setOff = (ids: ReadonlySet<string>) => setUnselected({ at: review?.at, ids });
    const toggle = (id: string, on: boolean) => {
        const next = new Set(off);
        if (on) next.delete(id);
        else next.add(id);
        setOff(next);
    };
    const sentCount = comments.filter(comment => comment.sentAt).length;
    const busy = sending || clearing;

    const send = async () => {
        setSending(true);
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
            setUnselected({ at: review?.at, ids: new Set([...off, ...sent]) });
        } catch (err) {
            setError(errorText(err));
        } finally {
            setSending(false);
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
        setClearing(true);
        setError(undefined);
        setResult(undefined);
        try {
            await clearGroupReview(group.id);
        } catch (err) {
            setError(errorText(err));
        } finally {
            setClearing(false);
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
                        {review.comments ? (
                            <PullRequestSections
                                group={group}
                                comments={comments}
                                summaries={review.summaries ?? {}}
                                isSelected={isSelected}
                                disabled={busy}
                                onToggle={toggle}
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
                        <Checkbox
                            checked={all}
                            indeterminate={!all && selected.length > 0}
                            disabled={busy}
                            label="All"
                            onChange={on => setOff(on ? new Set() : new Set(comments.map(comment => comment.id)))}
                        />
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
    isSelected(comment: GroupReviewComment): boolean;
    disabled: boolean;
    onToggle(id: string, on: boolean): void;
    onOpenPullRequest(repo: RepoRef, number: number): void;
}

/** One part for each pull request with a summary or comments, in the order of the group. */
function PullRequestSections({ group, comments, summaries, isSelected, disabled, onToggle, onOpenPullRequest }: SectionsProps) {
    // The list of the group loads the same queries. This adds no request.
    const loaded = useQueries({ queries: group.pullRequests.map(pr => pullRequestQuery(pr.repo, pr.number)) });
    const sections = group.pullRequests.flatMap((pr, index) => {
        const key = prKey(pr);
        const own = comments.filter(comment => comment.key === key);
        const summary = summaries[key];
        return own.length > 0 || summary ? [{ pr, key, own, summary, title: loaded[index]?.data?.title ?? pr.title ?? '' }] : [];
    });
    // A comment of a pull request that left the group stays visible, so the user can still read it.
    const keys = new Set(group.pullRequests.map(prKey));
    const orphans = comments.filter(comment => !keys.has(comment.key));
    if (sections.length === 0 && orphans.length === 0) return <p className="flow-field-note">The agent found no problem.</p>;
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

/** One comment: the check box, the place, the line of code, and the text. */
function CommentRow({
    comment,
    selected,
    disabled,
    onToggle
}: {
    comment: GroupReviewComment;
    selected: boolean;
    disabled: boolean;
    onToggle(on: boolean): void;
}) {
    return (
        <li className={`group-review-comment${selected ? ' selected' : ''}`}>
            <Checkbox checked={selected} disabled={disabled} aria-label={`Select the comment on ${commentPlace(comment)}`} onChange={onToggle} />
            <div className="group-review-comment-main">
                <div className="group-review-comment-head">
                    <span className="group-review-place" title={comment.side === 'LEFT' ? 'A removed line' : undefined}>
                        {commentPlace(comment)}
                    </span>
                    {comment.sentAt && (
                        <Chip tone="neutral" title={`Sent to the agent ${formatAgo(new Date(comment.sentAt).toISOString())}`}>
                            Sent
                        </Chip>
                    )}
                </div>
                {comment.lineText?.trim() && (
                    <pre className={`group-review-line${comment.side === 'LEFT' ? ' removed' : ''}`}>
                        <span className="group-review-line-number">{comment.line}</span>
                        <code>{comment.lineText}</code>
                    </pre>
                )}
                <Markdown className="group-review-comment-body" text={comment.body} />
            </div>
        </li>
    );
}
