import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { moveMenuFocus, useMenuClose } from '../use-menu';
import { Button, type ControlSize } from './Button';
import { ButtonGroup } from './ButtonGroup';
import { cx } from './cx';

/** An option of a split select button. */
export interface SplitSelectOption<T extends string> {
    value: T;
    /** The name of the option in the menu. */
    label: string;
    /** One sentence below the name. It tells what the option does. */
    detail: string;
    disabled?: boolean;
    /** The tooltip of the option. Use it to tell why the option is disabled. */
    title?: string;
}

interface Props<T extends string> {
    options: SplitSelectOption<T>[];
    /** The selected option. The main button runs the action with this option. */
    value: T;
    /** The text of the main button. */
    label: ReactNode;
    icon?: ReactNode;
    /** The look of the buttons. The default is "accent". */
    tone?: 'accent' | 'primary';
    disabled?: boolean;
    /** The tooltip of the main button. Use it to tell why the button is disabled. */
    title?: string;
    /** The height of the buttons. The default is "md". */
    size?: ControlSize;
    /** The tooltip of the arrow button. */
    menuTitle: string;
    /** The side of the button where the menu opens. The default is "up". */
    menuSide?: 'up' | 'down';
    className?: string;
    onSelect(value: T): void;
    onRun(): void;
}

/**
 * A split button as on GitHub. The main part runs the action with the selected option. The arrow opens a menu that
 * selects a different option. The menu does not run the action. With one option, only the main button shows.
 */
export function SplitSelectButton<T extends string>({
    options,
    value,
    label,
    icon,
    tone = 'accent',
    disabled,
    title,
    size,
    menuTitle,
    menuSide = 'up',
    className,
    onSelect,
    onRun
}: Props<T>) {
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);

    useMenuClose(open, root, () => setOpen(false));
    useEffect(() => {
        if (open) root.current?.querySelector<HTMLButtonElement>('.split-select-item.selected')?.focus();
    }, [open]);

    const main = (
        <Button variant={tone} size={size} icon={icon} disabled={disabled} title={title} onClick={onRun}>
            {label}
        </Button>
    );
    return (
        <div className={cx('split-select', className)} ref={root}>
            {options.length > 1 ? (
                <ButtonGroup tone={tone} size={size}>
                    {main}
                    <Button
                        variant={tone}
                        size={size}
                        className="button-group-arrow"
                        active={open}
                        title={menuTitle}
                        aria-label={menuTitle}
                        aria-haspopup="menu"
                        aria-expanded={open}
                        icon={<ChevronDown size={14} strokeWidth={1.8} />}
                        onClick={() => setOpen(current => !current)}
                    />
                </ButtonGroup>
            ) : (
                main
            )}
            {open && (
                <div
                    className={`split-select-menu ${menuSide}`}
                    role="menu"
                    onKeyDown={event => moveMenuFocus(event, [...(root.current?.querySelectorAll<HTMLElement>('.split-select-item:not(:disabled)') ?? [])])}
                >
                    {options.map(option => (
                        <button
                            type="button"
                            key={option.value}
                            role="menuitemradio"
                            aria-checked={option.value === value}
                            className={`split-select-item${option.value === value ? ' selected' : ''}`}
                            disabled={option.disabled}
                            title={option.title}
                            onClick={() => {
                                onSelect(option.value);
                                setOpen(false);
                            }}
                        >
                            <span className="split-select-check">{option.value === value && <Check size={14} strokeWidth={2} />}</span>
                            <span className="split-select-text">
                                <span className="split-select-title">{option.label}</span>
                                <span className="split-select-detail">{option.detail}</span>
                            </span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
