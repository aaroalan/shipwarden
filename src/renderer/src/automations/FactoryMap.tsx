import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { AUTOMATION_TEMPLATES, type Automation } from '@shared/automations';
import { factoryMap, type StationState } from '@shared/blueprints';
import { Button, Chip, cx, type ChipTone } from '../components/ui';

interface Props {
    automations: readonly Automation[];
    /** The repositories of all projects. */
    repos: readonly string[];
    onOpen(automation: Automation): void;
    /** Opens the editor with the automation template that fills a station. */
    onAdd(templateId: string): void;
    /** The buttons at the right of the title. */
    actions: ReactNode;
}

const STATE_CHIPS: Record<StationState, { tone: ChipTone; label: string; title: string }> = {
    on: { tone: 'success', label: 'On', title: 'An automation of this station is on.' },
    'dry-run': { tone: 'info', label: 'Dry run', title: 'The automations record what they would do, and do nothing.' },
    setup: { tone: 'warning', label: 'Needs setup', title: 'The automations need a value before they can run. Open one to see what it needs.' },
    off: { tone: 'neutral', label: 'Off', title: 'All automations of this station are off.' },
    missing: { tone: 'neutral', label: 'Empty', title: 'No automation does this work. You do it.' }
};

/**
 * The factory map: the stations of the line in order, from a new task to the cleanup after the merge. Each station
 * shows its automations and its state. A station without an automation shows the template that fills it.
 * `shipwarden factory map` and the MCP tool factory_map give the same data.
 */
export function FactoryMap({ automations, repos, onOpen, onAdd, actions }: Props) {
    const map = factoryMap(automations, repos);
    const gaps = map.filter(view => view.state === 'missing').length;
    return (
        <section className="automations-section" aria-labelledby="factory-map-title">
            <div className="automations-section-head">
                <div>
                    <h2 id="factory-map-title" className="automations-section-title">
                        Factory
                    </h2>
                    <p className="automations-section-description factory-map-description">
                        {gaps === 0
                            ? 'Each step of the work has an automation.'
                            : gaps === map.length
                              ? 'Each station is one step of the work. Add an automation to a station, or start from a blueprint.'
                              : `${gaps} of ${map.length} stations are empty. You do that work by hand.`}
                    </p>
                </div>
                <div className="factory-map-actions">{actions}</div>
            </div>
            <ol className="factory-map">
                {map.map((view, index) => {
                    const chip = STATE_CHIPS[view.state];
                    const template = AUTOMATION_TEMPLATES.find(item => item.id === view.station.suggestion);
                    return (
                        <li key={view.station.id} className={cx('factory-station', view.state === 'missing' && 'empty')}>
                            <div className="factory-station-head">
                                <span className="factory-station-number" aria-hidden="true">
                                    {index + 1}
                                </span>
                                <span className="factory-station-label">{view.station.label}</span>
                                <Chip tone={chip.tone} title={chip.title}>
                                    {chip.label}
                                </Chip>
                            </div>
                            <p className="factory-station-description">{view.station.description}</p>
                            {view.automations.length > 0 ? (
                                <ul className="factory-station-automations">
                                    {view.automations.map(automation => (
                                        <li key={automation.id}>
                                            <button
                                                type="button"
                                                className={cx('factory-station-automation', automation.status === 'off' && 'off')}
                                                title={`Edit "${automation.name}"`}
                                                onClick={() => onOpen(automation)}
                                            >
                                                {automation.name}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                template && (
                                    <div className="factory-station-add">
                                        <Button size="sm" icon={<Plus size={13} />} title={`Add "${template.name}"`} onClick={() => onAdd(template.id)}>
                                            Add
                                        </Button>
                                    </div>
                                )
                            )}
                        </li>
                    );
                })}
            </ol>
        </section>
    );
}
