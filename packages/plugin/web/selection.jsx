import {useEffect, useState} from "react";
import {Alert, Button, Select, Spin, Table, Tag} from "antd";
import {Link, useInstances, useModPacks, useRowNavigation} from "@clusterio/web_ui";
import {plural} from "./format.js";
import {affectedServers, packOptions, serverRows, suggestVersion, versionChoice, versionOptions} from "./selection.js";

export const packPath = id => "/mods/mod-packs/" + id + "/view";
const instancePath = id => "/instances/" + id + "/view";

function Affected({pack}) {
  const [instances, synced] = useInstances();
  if (!synced) return <Spin size="small"/>;
  const servers = affectedServers(instances, pack), wrong = servers.filter(({mismatch}) => mismatch);
  const names = servers.map(({name}) => name).join(", ");
  return <Alert type={wrong.length ? "warning" : "info"} showIcon message={servers.length
    ? "This also changes the mods on " + plural(servers.length, "game server") : "No game server is affected"}
  description={servers.length ? <>
    <p>This is Clusterio's default mod pack. {names} {servers.length === 1 ? "uses" : "use"} it and will load the new pack the next time {servers.length === 1 ? "it starts" : "they start"}. Running games aren't interrupted.</p>
    {wrong.map(({id, name, mismatch}) => <p key={id}><strong>{name}</strong> is set to Factorio {mismatch}, but this pack is for {pack.factorioVersion}.</p>)}
  </> : "Every server has its own mod pack."}/>;
}

export function PackPicker({selected, clients, client, onSaved, onCancel}) {
  const [packs, synced] = useModPacks();
  const [packId, setPackId] = useState(selected?.packId);
  const [version, setVersion] = useState(selected?.runtimeVersion);
  const [releases, setReleases] = useState();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState();
  useEffect(() => {
    let live = true;
    client.listReleases().then(found => live && setReleases(found), () => live && setReleases([]));
    return () => { live = false; };
  }, [client]);
  if (!synced) return <Spin size="small"/>;
  const pack = packs.get(packId), options = versionOptions(pack, clients, releases ?? []);
  const wanted = suggestVersion(options, version), choice = versionChoice(pack, wanted);
  const changesPack = packId !== selected?.packId;
  const unchanged = !changesPack && (!choice || choice === selected?.runtimeVersion);
  async function save() {
    setSaving(true);
    setError();
    try {
      await client.select({version: choice, packId: changesPack ? packId : undefined});
      onSaved();
    } catch (failure) {
      setError(failure.message);
      setSaving(false);
    }
  }
  return <div className="al-picker">
    <label><span>Mod pack</span>
      <Select aria-label="Mod pack" value={pack?.id} placeholder="Choose a mod pack" options={packOptions(packs)} onChange={setPackId}
        showSearch optionFilterProp="label" disabled={saving}/></label>
    <label><span>Factorio version</span>
      <Select aria-label="Factorio version" value={wanted} options={options} onChange={setVersion} loading={!releases}
        disabled={saving || !choice}/></label>
    {pack && !versionChoice(pack, "any") && <p className="al-quiet">This pack is made for exactly {pack.factorioVersion}. <Link to={packPath(pack.id)}>Change it on the pack's page</Link>.</p>}
    {pack && releases && !options.length && <p role="alert">No Factorio {pack.factorioVersion} release was found.</p>}
    {changesPack && pack && <Affected pack={pack}/>}
    {error && <p role="alert">Couldn't save the change. {error}</p>}
    <div>
      <Button type="primary" size="small" loading={saving} disabled={!wanted || unchanged} onClick={save}>Save</Button>{" "}
      <Button size="small" disabled={saving} onClick={onCancel}>Cancel</Button>
    </div>
  </div>;
}

export function Servers({defaultId}) {
  const [instances, synced] = useInstances();
  const [packs] = useModPacks();
  const open = useRowNavigation();
  if (!synced) return <Spin size="small"/>;
  const {running, others, unknown} = serverRows(instances, packs, defaultId);
  const columns = [
    {title: "Name", dataIndex: "name", render: (name, {id}) => <Link to={instancePath(id)}>{name}</Link>},
    {title: "Factorio", dataIndex: "version"},
    {title: "Mod pack", dataIndex: "pack", render: (name, {packId, isDefault, covered}) => <>
      {packId === undefined ? "Clusterio default" : <Link to={packPath(packId)}>{name}</Link>} {isDefault && <Tag>Default</Tag>}
      {!covered && <p className="al-quiet">Not the pack above, so some of its artwork may be missing.</p>}
    </>},
  ];
  return <>
    {running.length ? <Table size="small" rowKey="id" columns={columns} dataSource={running} pagination={false}
      scroll={{x: "max-content"}} onRow={({id}) => open(instancePath(id))}/> : !unknown && <p>No game servers are running.</p>}
    {unknown > 0 && <p role="status">{plural(unknown, "server")} can't be reached, so {unknown === 1 ? "it" : "they"} may still be running.</p>}
    {running.length > 0 && <p className="al-quiet">A server keeps its old mod pack until it restarts.</p>}
    <p className="al-quiet">{others > 0 && plural(others, "other server") + " not running. "}<Link to="/instances">All instances</Link></p>
  </>;
}
