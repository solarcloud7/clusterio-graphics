import {useEffect, useState} from "react";
import {Button, Modal, Progress, Select, Spin, Tooltip} from "antd";
import {CheckSquareFilled, CloudServerOutlined, DownloadOutlined, HistoryOutlined, SearchOutlined, UndoOutlined, WarningOutlined} from "@ant-design/icons";
import {Link, useInstances, useModPacks} from "@clusterio/web_ui";
import {exact, exportState, followers, instanceRows, otherExports, packOptions, packProblem, versionState, versions} from "./instances-view.js";

// Installed, downloading, or a button that downloads it.
function VersionButton({row, view, canManage, act, client}) {
  const {state, reason, download} = view, title = "Factorio " + row.version;
  if (state === "installed") {
    return <Tooltip title={title + " is installed"}><CheckSquareFilled className="al-installed" role="img" aria-label={title + " is installed"}/></Tooltip>;
  }
  if (["failed", "unread"].includes(state)) return <Tooltip title={reason}><WarningOutlined className={state === "failed" ? "al-failed" : undefined} role="img" aria-label={reason}/></Tooltip>;
  if (state === "none") return null;
  return <Tooltip title={state === "busy" ? view.label : download ? "Download " + title : reason}>
    <Button aria-label={"Download " + title} icon={<DownloadOutlined/>} loading={state === "busy"} disabled={!canManage || !download}
      onClick={() => act(() => client.downloadClient(row.version, row.packId))}/>
  </Tooltip>;
}

function Row({row, status, options, packs, access, client, onView, onChoose}) {
  const [busy, setBusy] = useState(), [error, setError] = useState();
  const {shared, version, packId, name} = row;
  const view = versionState(version, status), made = exportState(row, status);
  async function act(send) {
    setBusy(true);
    setError();
    try { setError((await send())?.error); } catch (failure) { setError(failure.message); }
    setBusy(false);
    access.refresh();
  }
  useEffect(() => setError(undefined), [version, packId]);
  const choose = change => act(() => onChoose(row, {version, packId, ...change}));
  const packName = packs.find(({value}) => value === packId)?.label ?? (packId === undefined ? undefined
    : packId === status.selected?.packId ? status.selected.name : "Deleted mod pack");
  const problem = shared && made.state === "none" ? packProblem(status) : undefined;
  const working = made.state === "working", canExport = access.canManage && made.ready && !working;
  const hint = !["installed", "unread"].includes(view.state) && version ? "Download Factorio " + version + " first" : undefined;
  return <tr className={shared ? "al-default" : undefined} data-row={shared ? "default" : name}>
    <th scope="row">
      {shared ? name : <Link to={"/instances/" + row.id + "/view"}>{name}</Link>}
      <div className="al-caption">{shared ? "Clusterio's default" : row.custom && access.canSelect
        ? <Button type="link" size="small" icon={<UndoOutlined/>} disabled={busy} aria-label={"Reset " + name + " to its server"}
          onClick={() => act(() => client.chooseInstance(row.id))}>Reset to server</Button> : row.custom ? "Custom" : "Same as the server"}</div>
    </th>
    <td>
      <div className="al-control">
        <Select className="al-version" aria-label={"Factorio version for " + name} placeholder="Select version" value={version} disabled={!access.canSelect || busy}
          options={options} showSearch onChange={value => choose({version: value})}/>
        <span className="al-slot"><VersionButton row={row} view={view} canManage={access.canManage && !busy} act={act} client={client}/></span>
      </div>
      {view.state === "busy" && <div className="al-progress"><Progress percent={view.percent ?? 100} status="active" showInfo={view.percent !== null}
        size="small" aria-label={"Factorio " + version + " download"}/><div className="al-caption" role="status">{view.label}</div></div>}
      {["missing", "unread"].includes(view.state) && view.reason && <div className="al-caption">{view.reason}</div>}
      {view.state === "failed" && <div className="al-caption al-failed">{view.reason}</div>}
    </td>
    <td><Select className="al-pack" aria-label={"Mod pack for " + name} placeholder="Select mod pack" value={packName === undefined ? undefined : packId}
      disabled={!access.canSelect || busy} options={packs.some(({value}) => value === packId) || packId === undefined ? packs : [...packs, {value: packId, label: packName}]}
      showSearch optionFilterProp="label" popupMatchSelectWidth={false} onChange={value => choose({packId: value})}/></td>
    <td>
      <div className="al-control">
        <Tooltip title={hint}><Button loading={working} disabled={!canExport}
          aria-label={"Export artwork for " + name} onClick={() => act(() => client.exportArtwork({version, packId}))}>Export</Button></Tooltip>
        <Tooltip title={made.viewable ? "View this artwork" : "Nothing exported yet"}><Button aria-label={"View artwork for " + name} icon={<SearchOutlined/>}
          disabled={!made.viewable} onClick={() => onView({version, packId})}/></Tooltip>
      </div>
      <div className={"al-caption" + (error || problem || made.state === "failed" ? " al-failed" : "")} role={error ? "alert" : undefined}>{error ?? problem ?? made.caption}</div>
    </td>
  </tr>;
}

function Earlier({rows, packs, onView}) {
  if (!rows.length) return null;
  return <section className="al-panel al-table" data-section="earlier">
    <div className="al-heading"><h3><HistoryOutlined/>Earlier exports</h3></div>
    <table aria-label="Earlier exports">
      <thead><tr><th>Mod pack</th><th>Factorio version</th><th>Exported</th><th>View</th></tr></thead>
      <tbody>{rows.map(row => {
        const name = packs.find(({value}) => value === row.packId)?.label ?? "Deleted mod pack";
        return <tr key={row.version + "/" + row.packId}><th scope="row">{name}</th><td>{row.version}</td>
          <td className="al-caption">{exportState(row, {clients: [], exports: [row]}).caption}</td>
          <td><Button aria-label={"View artwork for " + name + " with Factorio " + row.version} icon={<SearchOutlined/>}
            onClick={() => onView(row)}/></td></tr>;
      })}</tbody>
    </table>
  </section>;
}

function Panels({status, client, access, instances, packs, synced, onView}) {
  const [releases, setReleases] = useState([]), [asking, setAsking] = useState();
  useEffect(() => {
    let live = true;
    if (access.canSelect) client.listReleases().then(found => live && setReleases(found), () => {});
    return () => { live = false; };
  }, [client, access.canSelect]);
  const known = versions(status, releases), rows = instanceRows(status, instances, known);
  const options = versions(status, releases, rows.map(({version}) => version)), choices = packOptions(packs);

  async function choose(row, next) {
    if (!row.shared) {
      if (next.version && next.packId !== undefined) await client.chooseInstance(row.id, next);
      return;
    }
    const pack = next.packId !== row.packId, servers = pack ? followers(instances) : [];
    if (servers.length && !await new Promise(answer => setAsking({servers, name: choices.find(({value}) => value === next.packId)?.label, answer}))) return;
    // A first pack brings its own version, so the row is complete after one choice.
    const version = next.version ?? exact(packs.get(next.packId)?.factorioVersion, known);
    // Another pack must not quietly change the version this row shows.
    await client.select({version: !pack && version === row.version ? undefined : version, packId: pack ? next.packId : undefined});
  }
  const close = yes => { asking.answer(yes); setAsking(); };
  return <>
    <section className="al-panel al-table" data-section="instances">
      <div className="al-heading"><h3><CloudServerOutlined/>Instances</h3></div>
      <table aria-label="Instances">
        <thead><tr><th>Instance</th><th>Factorio version</th><th>Mod pack</th><th>Artwork</th></tr></thead>
        <tbody>{rows.map(row => <Row key={row.key} row={row} status={status} options={options} packs={choices} access={access} client={client}
          onView={onView} onChoose={choose}/>)}</tbody>
      </table>
      {!synced && <Spin size="small"/>}
    </section>
    <Earlier rows={otherExports(status, rows)} packs={choices} onView={onView}/>
    <Modal open={!!asking} title="Change Clusterio's default mod pack?" okText="Change it" onOk={() => close(true)} onCancel={() => close(false)} destroyOnHidden>
      {asking && <p>{asking.servers.join(", ")} {asking.servers.length === 1 ? "uses" : "use"} the default, so {asking.servers.length === 1 ? "it" : "they"} will
        also load {asking.name} at the next start. Running games aren't interrupted.</p>}
    </Modal>
  </>;
}

function Listed(props) {
  const [instances, first] = useInstances(), [packs, second] = useModPacks();
  return <Panels {...props} instances={instances} packs={packs} synced={first && second}/>;
}

const none = new Map();
export const Instances = props => props.access.canList ? <Listed {...props}/> : <Panels {...props} instances={none} packs={none} synced/>;
