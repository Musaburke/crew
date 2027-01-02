import { useState, type FormEvent } from 'react';
import { useModal } from './useModal';
import { Avatar, ColourPicker, type Look } from './shared';
import { NAME_MAX } from './logic';
import type { ActionInput } from '../../core/actions';
import { HOSTED, signOut } from './api';

/** Your name and colour, as the team sees them. The photo is always your GitHub one; your login always shows. */
export function Profile({ me, colours, onColours, act, onClose, setupHidden, showSetup, look, onLook }: {
  look: Look; onLook: (l: Look) => void;
  me: { login: string; name: string }; colours: { main: string; accent: string }; onColours: (m: string, a: string) => void;
  act: (a: ActionInput) => string | null; onClose: () => void; setupHidden: boolean; showSetup: () => void;
}) {
  const [name, setName] = useState(me.name);
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  const ref = useModal<HTMLFormElement>(true);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const err = act({ name: 'setProfile', display: name, colour: colours.main });
    if (err) setError(err);
    else onClose();
  };
  return (
    <>
      <div className="modal-scrim" onClick={onClose} />
      <form ref={ref} className="confirm profile glass" role="dialog" aria-modal="true" aria-labelledby="profile-title" onSubmit={submit} noValidate>
        <div className="profile-who">
          <Avatar login={me.login} main={colours.main} size={52} />
          <div>
            <h2 id="profile-title">Your profile</h2>
            <p>@{me.login} · your photo comes from GitHub</p>
          </div>
        </div>
        <label className="labelled">
          <span>Name the team sees</span>
          <input className="text-field" value={name} maxLength={NAME_MAX} onChange={(e) => { setName(e.target.value); setError(''); }} autoFocus aria-invalid={!!error} aria-describedby={error ? 'profile-err' : undefined} />
        </label>
        <div className="labelled profile-colour">
          <span>Your colour</span>
          <button type="button" className="swatch" aria-label="How crew looks: mode, background and colours" aria-expanded={picking} onClick={() => setPicking((v) => !v)} />
          <small>Teammates see your cards in your main colour.</small>
          {picking && <ColourPicker className="down" main={colours.main} accent={colours.accent} onPick={onColours} look={look} onLook={onLook} onClose={() => setPicking(false)} />}
        </div>
        {setupHidden && <p className="profile-hidden">You hid Get set up. <button type="button" className="link-btn" onClick={showSetup}>Show it again</button></p>}
        {error && <p className="form-error" id="profile-err" role="alert">{error}</p>}
        <div className="form-actions">
          {HOSTED && <button type="button" className="btn-quiet small profile-out" onClick={() => { void signOut().then((ok) => { if (!ok) setError('Couldn’t sign you out. Check your connection and try again.'); }); }}>Sign out</button>}
          <button type="button" className="btn-quiet small" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn small">Save</button>
        </div>
      </form>
    </>
  );
}
