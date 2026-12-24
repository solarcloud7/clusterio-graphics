import {useEffect, useRef, useState} from "react";
import {Alert, Button, Progress, Spin} from "antd";
import {Link} from "@clusterio/web_ui";
import {marks, stateNames} from "./format.js";
import {PackPicker, Servers, packPath} from "./selection.jsx";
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
  return [state, () => ask.current()];
}

function State({state, label}) {
  return <span className="al-state" data-state={state}>
    <span role="img" aria-label={stateNames[state]}>{marks[state]}</span> {label}
  </span>;
}

function Pack({pack, status, canSelect, client, onSaved}) {
  const [changing, setChanging] = useState(false);
  const change = canSelect && (changing ? <PackPicker selected={status.selected} clients={status.clients} client={client}
    onCancel={() => setChanging(false)} onSaved={() => { setChanging(false); onSaved(); }}/>
    : <Button size="small" onClick={() => setChanging(true)}>{pack ? "Change" : "Choose a mod pack"}</Button>);
  if (!pack) return <><p className="al-quiet">No default mod pack is set in Clusterio.</p>{change}</>;
  return <>
    <p><strong><Link to={packPath(pack.id)}>{pack.name}</Link></strong> <State {...pack}/></p>
    {pack.lines.map(line => <p key={line}>{line}</p>)}
    <p className="al-quiet">{pack.versions}</p>
    <p className="al-quiet">{pack.work}</p>
    <p className="al-quiet">This is Clusterio's default mod pack. <Link to="/mods">All mod packs</Link></p>
    {change}
  </>;
}

function Download({client: {version, download}, canDownload, onDownload}) {
  const [error, setError] = useState();
  const [asking, setAsking] = useState(false);
  const {step, reason, percent} = download;
  async function start() {
    setAsking(true);
    setError((await onDownload(version).catch(failure => ({error: failure.message}))).error);
    setAsking(false);
  }
  if (step === "busy") return percent == null ? null : <Progress percent={percent} size="small" aria-label={"Factorio " + version + " download"}/>;
  if (step === "manual") return <details>
    <summary>How to add it</summary>
    {reason && <p>{reason}</p>}
    <p>The server administrator puts the full Factorio {version} client in the library's client folder. It can't be uploaded here.</p>
  </details>;
  if (!canDownload) return <p className="al-quiet">Someone who can manage the Asset Library can download it here.</p>;
  if (step === "account") return <p>To download it here, set the Factorio username and token in Clusterio's <Link to="/controller">controller settings</Link>.</p>;
  return <>
    {(error || reason) && <p role="alert">{error || reason}</p>}
    <Button type="primary" size="small" loading={asking} onClick={start}>
      {step === "failed" ? "Try again" : "Download Factorio " + version}</Button>
  </>;
}

function Clients({clients, ...download}) {
  if (!clients.length) return <p className="al-quiet">Factorio isn't installed for the library yet. Mod artwork still works, but packs and base game artwork need it.</p>;
  return <ul>{clients.map(client => <li key={client.key}>
    <p><strong>{client.version === "unknown" ? "Unknown version" : client.version}</strong> <State {...client}/></p>
    {client.reason && <p>{client.reason}</p>}
    <p className="al-quiet">{[client.detail, client.usedBy && (client.missing ? "needed by " : "used by ") + client.usedBy]
      .filter(Boolean).join(" · ")}</p>
    {client.location && <p className="al-quiet">Installed in {client.location}</p>}
    {client.includes && <p className="al-quiet">Includes {client.includes}</p>}
    {client.missing && <Download client={client} {...download}/>}
  </li>)}</ul>;
}

function Apps({apps}) {
  return <ul>{apps.map(app => <li key={app.name}><p><strong>{app.name}</strong> <State {...app}/></p></li>)}</ul>;
}

export function LibraryStatus({client, refreshes, access}) {
  const [{status, error}, ask] = useStatus(client, refreshes);
  async function download(version) {
    const reply = await client.downloadClient(version);
    ask();
    return reply;
  }
  const view = status && statusView(status);
  let content = <Spin/>;
  if (error) content = <Alert type="error" showIcon message="Couldn't load the library status" description={error}/>;
  else if (view?.problem) {
    const {state, title, reason} = view.problem;
    content = <Alert type={state === "failed" ? "error" : "warning"} showIcon message={title} description={reason}/>;
  } else if (view) content = <>
    <dl>
      <div data-section="pack"><dt>Mod pack</dt><dd><Pack pack={view.pack} status={status} client={client}
        canSelect={access.canSelect} onSaved={ask}/></dd></div>
      <div data-section="clients"><dt>Factorio game files</dt><dd><Clients clients={view.clients} canDownload={access.canDownload} onDownload={download}/></dd></div>
      {access.canList && <div data-section="servers"><dt>Running game servers</dt><dd><Servers defaultId={status.selected?.packId}/></dd></div>}
      {view.apps?.length > 0 && <div data-section="apps"><dt>Used by</dt><dd><Apps apps={view.apps}/></dd></div>}
    </dl>
    <p className="al-quiet al-observed">Status from {view.observed}</p>
  </>;
  return <section className="al-library" aria-label="Library status" aria-busy={!status && !error}>{content}</section>;
}
