import React from 'react';
import Icon from 'components/AppIcon';
import { Button as BoardButton } from 'components/base/buttons/button';
import { cx } from 'utils/cx';

// The app's one Button, drawn by BoardUI's Button. Old props keep working: variant (outline/text/link → secondary/ghost), size (2xs/xs → xs, sm → small, rest → medium),
// icon / iconName, loading, fullWidth. shortcut: success/warning/info variants render as primary (nothing uses them), `shape` is ignored (BoardUI sets its own radius).
const VARIANT = { primary: 'primary', secondary: 'secondary', outline: 'secondary', ghost: 'ghost', text: 'ghost', link: 'ghost', danger: 'danger' };
const SIZE = { '2xs': 'xs', xs: 'xs', sm: 'small', small: 'small', medium: 'medium' };
const ICON_PX = { xs: 14, small: 16, medium: 18 };

const Spinner = ({ className }) => (
    <svg className={cx('animate-spin', className)} fill="none" viewBox="0 0 24 24" aria-hidden="true">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
);

const Button = React.forwardRef(({
    children, variant = 'primary', size = 'md', fullWidth = false, disabled = false, loading = false,
    icon = null, iconName = null, iconPosition = 'left', iconSize = null, iconColor = null, trailingIcon = null,
    type = 'button', className = '', shape, ...rest
}, ref) => {
    const s = SIZE[size] || 'medium';
    const GlyphIcon = iconName ? ({ className: c }) => <span style={iconColor ? { color: iconColor } : undefined} className={c}><Icon name={iconName} size={iconSize || ICON_PX[s]} /></span> : null;
    const ElementIcon = icon && !iconName ? ({ className: c }) => React.cloneElement(icon, { className: cx(c, icon.props?.className) }) : null;
    const Glyph = loading ? Spinner : (GlyphIcon || ElementIcon);
    const right = iconPosition === 'right' && !loading;
    const Trail = trailingIcon ? ({ className: c }) => React.cloneElement(trailingIcon, { className: cx(c, trailingIcon.props?.className) }) : null;
    return (
        <BoardButton
            ref={ref}
            type={type}
            variant={VARIANT[variant] || 'primary'}
            size={s}
            disabled={disabled || loading}
            className={cx(fullWidth && 'w-full', className)}
            {...(Glyph && !right ? { leadingIcon: Glyph } : {})}
            {...(Glyph && right ? { trailingIcon: Glyph } : Trail ? { trailingIcon: Trail } : {})}
            {...rest}
        >
            {children}
        </BoardButton>
    );
});

Button.displayName = 'Button';

export default Button;
