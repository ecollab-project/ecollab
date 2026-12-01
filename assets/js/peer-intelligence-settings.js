(() => {
    const card = document.getElementById('peerIntelligenceSettings');
    if (!card) return;
    const toggle = card.querySelector('input');
    const detail = card.querySelector('[data-details]');
    const list = card.querySelector('ul');
    const status = card.querySelector('[role="status"]');
    const url = card.dataset.base + '/API/chat/peer-intelligence.php';
    const csrf = document.querySelector('meta[name="csrf-token"]').content;
    let settings = null;
    let busy = false;

    function render() {
        toggle.checked = settings.enabled;
        toggle.disabled = busy || (!settings.available && !settings.enabled);
        detail.hidden = !settings.enabled;
        list.replaceChildren();
        const ignored = new Set(settings.ignored);
        for (const key of new Set([...settings.inferred, ...settings.ignored])) {
            const item = document.createElement('li');
            const hidden = ignored.has(key);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'btn secondary';
            button.textContent = hidden ? 'Restore' : 'Hide';
            button.setAttribute('aria-label', button.textContent + ' ' + settings.topics[key]);
            button.disabled = busy || !settings.available;
            button.addEventListener('click', () => {
                const next = new Set(settings.ignored);
                if (hidden) next.delete(key);
                else next.add(key);
                update({enabled: true, ignored: [...next]});
            });
            item.append(document.createTextNode(settings.topics[key] + ' '), button);
            list.append(item);
        }
        card.querySelector('[data-empty]').hidden = list.childElementCount > 0;
    }

    async function update(body) {
        if (busy) return;
        busy = true;
        if (settings) render();
        status.textContent = '';
        try {
            const response = await fetch(url, body ? {
                method: 'POST', credentials: 'same-origin', cache: 'no-store',
                headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf},
                body: JSON.stringify({...body, revision: settings.revision}),
            } : {credentials: 'same-origin', cache: 'no-store'});
            const result = await response.json();
            if (response.status === 409) {
                const latest = await fetch(url, {credentials: 'same-origin', cache: 'no-store'});
                if (latest.ok) settings = await latest.json();
            }
            if (!response.ok) throw new Error(result.error || 'Unable to load adaptive matching.');
            settings = result;
            status.textContent = body ? (result.enabled ? 'Saved. Your signals update at the next refresh.' : 'Adaptive matching turned off. Derived data cleared.')
                : (result.available || result.enabled ? '' : 'Available to students with AI Suggested Matches enabled and profile visibility set to Everyone.');
        } catch (error) {
            status.textContent = error.message || 'Adaptive matching is temporarily unavailable.';
        } finally {
            busy = false;
            if (settings) render();
        }
    }

    toggle.addEventListener('change', () => update({enabled: toggle.checked}));
    document.addEventListener('ecollab:peer-preferences-changed', () => update());
    update();
})();
