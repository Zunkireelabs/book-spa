import React from 'react';
import { HelpCircle } from 'lucide-react';
import { MaleAvatar, FemaleAvatar } from './GenderAvatars';
import iconRegistry from './iconRegistry';

// Names lucide has no icon for: the avatar pictures every gender control uses.
const EXTRA_ICONS = { Male: MaleAvatar, Female: FemaleAvatar };

// Icons come from an explicit generated registry rather than a `import * as
// LucideIcons` namespace import. The namespace form defeats tree-shaking, so
// all 5,293 lucide exports were being bundled for the 165 this app uses — about
// 1.1 MB of the old single-chunk build. Regenerate the registry with
// `node scripts/gen-icon-registry.mjs` after introducing a new icon name.
function Icon({
    name,
    size = 24,
    color = "currentColor",
    className = "",
    strokeWidth = 2,
    ...props
}) {
    const IconComponent = iconRegistry[name] || EXTRA_ICONS[name];

    if (!IconComponent) {
        return <HelpCircle size={size} color="gray" strokeWidth={strokeWidth} className={className} {...props} />;
    }

    return <IconComponent
        size={size}
        color={color}
        strokeWidth={strokeWidth}
        className={className}
        {...props}
    />;
}
export default Icon;
