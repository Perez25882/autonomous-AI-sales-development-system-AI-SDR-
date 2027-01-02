'use client';

import { createContext, startTransition, useActionState, useContext, useEffect, useId, useRef } from 'react';

const FormState = createContext({});

/**
 * A form bound to a server action. Shows progress, success, and errors, and
 * keeps what was typed when something is wrong.
 */
export function Form({ action, submit, pending: pendingLabel = 'Working…', quiet = false, danger = false, resetOnSuccess = false, inline = false, label, children }) {
  const [state, dispatch, pending] = useActionState(action, null);
  const form = useRef(null);

  useEffect(() => {
    if (state?.ok && resetOnSuccess) form.current?.reset();
    if (state?.errors) form.current?.querySelector('[aria-invalid="true"]')?.focus();
  }, [state, resetOnSuccess]);

  return (
    <FormState value={state ?? {}}>
      <form
        ref={form}
        action={dispatch}
        aria-label={label}
        className={inline ? 'form form-inline' : 'form'}
        onSubmit={(event) => {
          // React clears a form after its action runs. Dispatching keeps the input.
          event.preventDefault();
          const data = new FormData(event.currentTarget, event.nativeEvent.submitter);
          startTransition(() => dispatch(data));
        }}
      >
        {children}
        {submit && (
          <button type="submit" disabled={pending} className={danger ? 'button-danger' : quiet ? undefined : 'button-main'}>
            {pending ? pendingLabel : submit}
          </button>
        )}
        {state?.message && !pending && (
          <div className={`form-message ${state.ok ? 'state-good' : 'state-bad'}`} role={state.ok ? 'status' : 'alert'}>
            <p>{state.message}</p>
            {state.details?.length > 0 && <ul>{state.details.map((item) => <li key={item}>{item}</li>)}</ul>}
            {state.secret && <input className="secret" readOnly value={state.secret} aria-label="Copy this value" onFocus={(event) => event.target.select()} />}
          </div>
        )}
      </form>
    </FormState>
  );
}

/** A labelled control with help and error text tied to it for screen readers. */
export function Field({ label, name, help, options, type = 'text', rows, ...props }) {
  const id = useId();
  const { errors } = useContext(FormState);
  const error = errors?.[name.replace('[]', '')];
  const shared = {
    id, name, 'aria-invalid': error ? true : undefined,
    'aria-describedby': [help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(' ') || undefined,
    ...props,
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {options ? (
        <select {...shared}>{options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select>
      ) : rows ? <textarea rows={rows} {...shared} /> : <input type={type} {...shared} />}
      {help && <p id={`${id}-help`} className="help">{help}</p>}
      {error && <p id={`${id}-error`} className="state-bad help">{error}</p>}
    </div>
  );
}

export function Check({ label, name, ...props }) {
  return <label className="check"><input type="checkbox" name={name} {...props} /><span>{label}</span></label>;
}

export function CheckGroup({ legend, name, options, selected = [] }) {
  const { errors } = useContext(FormState);
  return (
    <fieldset className="field">
      <legend>{legend}</legend>
      <div className="check-grid">
        {options.map(([value, text]) => <Check key={value} name={`${name}[]`} value={value} label={text} defaultChecked={selected.includes(value)} />)}
      </div>
      {errors?.[name] && <p className="state-bad help">{errors[name]}</p>}
    </fieldset>
  );
}
