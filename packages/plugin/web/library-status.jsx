import {useEffect, useRef, useState} from "react";
import {Alert, Spin} from "antd";
import {marks, stateNames} from "./format.js";
import {isActive, statusView} from "./status-view.js";

const poll = 2_000, slowest = 30_000;

// Ask once when the page opens, on Refresh and when the tab is shown again.
// Keep asking only while work is unfinished, with one request at a time.
function useStatus(client, refreshes) {
  const [state, setState] = useState({});
  const ask = useRef();
  useEffect(() => {
    let live = true, busy = false, again = false, active = false, failures = 0, timer;
    async function load() {
      clearTimeout(timer);
      if (busy) return void (again = true);
      busy = true;
      let next;
      try { next = {status: await client.getStatus()}; }
      catch (error) { next = {error: error.message}; }
      if (!live) return;
      busy = false;
      if (next.status?.ok) {
        failures = 0;
        active = isActive(next.status);
      } else failures++;
      setState(next);
      if (again) {
        again = false;
        load();
      } else if (active && !document.hidden) timer = setTimeout(load, Math.min(poll * 2 ** failures, slowest));
    }
    const shown = () => document.hidden ? clearTimeout(timer) : load();
    document.addEventListener("visibilitychange", shown);
    ask.current = load;
    load();
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [client]);
  const first = useRef(refreshes);
  useEffect(() => {
    if (refreshes !== first.current) ask.current();
    first.current = refreshes;
  }, [refreshes]);
  return state;
}

function State({state, label}) {
  return <span className="al-state" data-state={state}>
    <span role="img" aria-label={stateNames[state]}>{marks[state]}</span> {label}
  </span>;
}

function Pack({pack}) {
  if (!pack) return <p className="al-quiet">No default mod pack is set in Clusterio.</p>;
  return <>
    <p><strong>{pack.name}</strong> <State {...pack}/></p>
    {pack.lines.map(line => <p key={line}>{line}</p>)}
    <p className="al-quiet">{pack.versions}</p>
    <p className="al-quiet">{pack.work}</p>
  </>;
}

function Clients({clients}) {
  if (!clients.length) return <p className="al-quiet">No Factorio client is registered. Mod artwork still works, but packs and base game artwork need one.</p>;
  return <ul>{clients.map(client => <li key={client.key}>
    <p><strong>{client.version === "unknown" ? "Unknown version" : client.version}</strong> <State {...client}/></p>
    {client.reason && <p>{client.reason}</p>}
    <p className="al-quiet">{[client.detail, client.usedBy && (client.missing ? "needed by " : "used by ") + client.usedBy]
      .filter(Boolean).join(" · ")}</p>
    {client.includes && <p className="al-quiet">Includes {client.includes}</p>}
    {client.missing && <details>
      <summary>How to add it</summary>
      <p>The server administrator puts the full Factorio {client.version} client in the library's client folder. It can't be uploaded here.</p>
    </details>}
  </li>)}</ul>;
}

function Apps({apps}) {
  if (!apps) return <p className="al-quiet">Not reported.</p>;
  if (!apps.length) return <p className="al-quiet">No app has said which artwork it needs yet.</p>;
  return <ul>{apps.map(app => <li key={app.name}><p><strong>{app.name}</strong> <State {...app}/></p></li>)}</ul>;
}

export function LibraryStatus({client, refreshes}) {
  const {status, error} = useStatus(client, refreshes);
  const view = status && statusView(status);
  let content = <Spin/>;
  if (error) content = <Alert type="error" showIcon message="Couldn't load the library status" description={error}/>;
  else if (view?.problem) {
    const {state, title, reason} = view.problem;
    content = <Alert type={state === "failed" ? "error" : "warning"} showIcon message={title} description={reason}/>;
  } else if (view) content = <>
    <dl>
      <div data-section="pack"><dt>Pack</dt><dd><Pack pack={view.pack}/></dd></div>
      <div data-section="clients"><dt>Clients</dt><dd><Clients clients={view.clients}/></dd></div>
      {view.pack && <div data-section="apps"><dt>Apps</dt><dd><Apps apps={view.apps}/></dd></div>}
    </dl>
    <p className="al-quiet al-observed">Status from {view.observed}</p>
  </>;
  return <section className="al-library" aria-label="Library status" aria-busy={!status && !error}>{content}</section>;
}
