// React owns the director controls and their state. Use Hydro's theme for their presentation,
// including controls React mounts in a portal outside the main application.
const selector = '.MuiButton-root, .MuiAppBar-root, .MuiTable-root, .MuiDialog-paper, .MuiListItemButton-root';
function applyTheme(element) {
    const classes = element.classList;
    if (classes.contains('MuiButton-root')) {
        classes.add('button', 'compact');
        classes.toggle('primary', classes.contains('MuiButton-containedPrimary'));
    } else if (classes.contains('MuiTable-root')) classes.add('data-table');
    else if (classes.contains('MuiListItemButton-root')) classes.add('menu__link');
    else classes.add('section');
}

function applyTree(element) {
    if (element.matches(selector)) applyTheme(element);
    element.querySelectorAll(selector).forEach(applyTheme);
}

new MutationObserver(records => {
    for (const record of records) {
        if (record.type === 'attributes') {
            // A React state change can replace className, including the host classes.
            const target = record.target;
            if (target.matches(selector) && !target.matches('.button, .data-table, .section, .menu__link')) applyTheme(target);
        } else {
            for (const node of record.addedNodes) if (node instanceof HTMLElement) applyTree(node);
        }
    }
}).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
applyTree(document.body);
