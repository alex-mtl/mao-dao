// Google sign-in for the upload (Google Identity Services, token flow): the access token stays in this tab.
const SCOPE = 'https://www.googleapis.com/auth/youtube.upload';
let script = null;

export function loadGoogle() {
    script ||= new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://accounts.google.com/gsi/client';
        s.onload = resolve;
        s.onerror = () => { script = null; s.remove(); reject(new Error('Google sign-in did not load')); };
        document.head.appendChild(s);
    });
    return script;
}

/** opens Google's window (call from a click, after loadGoogle); resolves with the access token */
export function signIn(clientId) {
    return new Promise((resolve, reject) => {
        window.google.accounts.oauth2.initTokenClient({
            client_id: clientId,
            scope: SCOPE,
            callback: (r) => (r.access_token && window.google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)
                ? resolve(r.access_token)
                : reject(new Error(r.error || 'no permission to upload'))),
            error_callback: (e) => reject(new Error(e.type || 'sign-in failed')),
        }).requestAccessToken();
    });
}
