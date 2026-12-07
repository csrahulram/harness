// Signs a household member in and keeps their profile in step
const authPort = document.querySelector('meta[name="api-port"]')?.content ?? '5200';
const authUrl = `http://${location.hostname}:${authPort}`;

const gate = document.getElementById('gate');
const who = document.getElementById('who');
const whoName = document.getElementById('who-name');
const authForm = document.getElementById('auth-form');
const username = document.getElementById('username');
const password = document.getElementById('password');
const displayname = document.getElementById('displayname');
const authGo = document.getElementById('auth-go');
const authNote = document.getElementById('auth-note');
const tabIn = document.getElementById('tab-signin');
const tabUp = document.getElementById('tab-signup');
const promptForm = document.getElementById('prompt-form');
const threadBox = document.getElementById('thread');

const relations = document.getElementById('relations');
const relationList = document.getElementById('relation-list');

let mode = 'signin';

const Session = {
    token: localStorage.getItem('harness-token'),
    username: localStorage.getItem('harness-username'),
    profile: null,
};

function setMode(next) {
    mode = next;
    tabIn.classList.toggle('active', next === 'signin');
    tabUp.classList.toggle('active', next === 'signup');
    displayname.hidden = next === 'signin';
    authGo.textContent = next === 'signin' ? 'Sign in' : 'Create account';
    password.autocomplete = next === 'signin' ? 'current-password' : 'new-password';
    authNote.textContent = '';
}

function offerSignin(name) {
    setMode('signin');
    username.value = name;
    password.value = '';
    authNote.textContent = name + ' already exists. Sign in with their password.';
    password.focus();
}

function signedIn(data) {
    Session.token = data.token;
    Session.username = data.username;
    Session.profile = data.profile;
    localStorage.setItem('harness-token', data.token);
    localStorage.setItem('harness-username', data.username);

    gate.hidden = true;
    who.hidden = false;
    promptForm.hidden = false;
    threadBox.hidden = false;
    whoName.textContent = data.profile?.displayName ?? data.username;
    drawRelations();
    document.getElementById('prompt')?.focus();
    window.dispatchEvent(new CustomEvent('harness-signin', { detail: Session }));
}

function signedOut() {
    Session.token = null;
    Session.username = null;
    Session.profile = null;
    localStorage.removeItem('harness-token');
    localStorage.removeItem('harness-username');

    gate.hidden = false;
    who.hidden = true;
    promptForm.hidden = true;
    threadBox.hidden = true;
    threadBox.innerHTML = '';
    username.focus();
}

tabIn.onclick = () => setMode('signin');
tabUp.onclick = () => setMode('signup');

authForm.addEventListener('submit', async event => {
    event.preventDefault();
    authNote.textContent = '';
    authGo.disabled = true;

    try {
        const response = await fetch(`${authUrl}/api/${mode}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: username.value,
                password: password.value,
                displayName: displayname.value,
            }),
        });

        const data = await response.json();
        if (data.code === 'taken') offerSignin(data.username ?? username.value);
        else if (!response.ok) authNote.textContent = data.error ?? 'That did not work';
        else { password.value = ''; signedIn(data); }
    } catch (error) {
        authNote.textContent = `Cannot reach the agent: ${error.message}`;
    }

    authGo.disabled = false;
});

document.getElementById('signout').onclick = async () => {
    await fetch(`${authUrl}/api/signout`, { method: 'POST', headers: Session.headers() }).catch(() => {});
    signedOut();
};

Session.headers = () => ({
    'Content-Type': 'application/json',
    ...(Session.token ? { Authorization: `Bearer ${Session.token}` } : {}),
});

function drawRelations() {
    relationList.innerHTML = '';
    for (const item of Session.profile?.relations ?? []) {
        const row = document.createElement('div');
        row.className = 'relation';
        row.textContent = `${item.who} — ${item.relation}`;
        const drop = document.createElement('button');
        drop.type = 'button';
        drop.textContent = '×';
        drop.onclick = () => saveRelations((Session.profile.relations ?? []).filter(other => other !== item));
        row.append(drop);
        relationList.append(row);
    }
}

async function saveRelations(list) {
    const response = await fetch(`${authUrl}/api/profile`, {
        method: 'POST',
        headers: Session.headers(),
        body: JSON.stringify({ relations: list }),
    });
    const data = await response.json();
    if (data.profile) { Session.profile = data.profile; drawRelations(); }
}

document.getElementById('relations-open').onclick = () => relations.showModal();
document.getElementById('relations-close').onclick = () => relations.close();
document.getElementById('rel-add').onclick = () => {
    const whoValue = document.getElementById('rel-who').value.trim();
    const what = document.getElementById('rel-what').value.trim();
    if (!whoValue || !what) return;
    saveRelations([...(Session.profile?.relations ?? []), { who: whoValue, relation: what }]);
    document.getElementById('rel-who').value = '';
    document.getElementById('rel-what').value = '';
};

async function resume() {
    const household = await fetch(`${authUrl}/api/household`).then(r => r.json()).catch(() => null);
    if (household?.setupNeeded) {
        setMode('signup');
        authNote.textContent = 'No one here yet. Create the first account.';
    }

    if (!Session.token) return signedOut();

    const response = await fetch(`${authUrl}/api/me`, { headers: Session.headers() });
    if (!response.ok) return signedOut();

    const data = await response.json();
    signedIn({ token: Session.token, username: data.username, profile: data.profile });
}

window.Session = Session;
resume();
