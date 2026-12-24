import {useEffect, useRef, useState} from "react";
import {Alert, Spin} from "antd";
import {ApiOutlined} from "@ant-design/icons";
import {Connections} from "./connections.jsx";
import {Instances} from "./instances.jsx";
import {isActive, statusView} from "./status-view.js";
import {interval} from "./updates.js";

const poll = 2_000, slowest = 30_000;

// Ask when the page opens and when the tab is shown again. Keep asking while the tab is visible, more often
// while work is unfinished, with one request at a time.
export function useStatus(client) {
  const [state, setState] = useState({});
  const ask = useRef(() => {});
  useEffect(() => {
    if (!client) return undefined;
    let live = true, busy = false, again = false, failures = 0, delay, timer;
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
        delay = isActive(next.status) ? poll : interval;
      } else {
        failures++;
        // The library starts within seconds, and asking doesn't leave the controller.
        if (next.status?.code === "not_configured") failures = 0;
        delay = poll * 2 ** Math.min(failures, 4);
      }
      setState(next);
      if (again) {
        again = false;
        load();
      } else if (!document.hidden) timer = setTimeout(load, Math.min(delay, slowest));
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
  return [state, () => ask.current()];
}

export function Overview({state: {status, error}, onChanged, access, ...rest}) {
  const problem = status && statusView(status).problem;
  let content = <Spin/>;
  if (error) content = <Alert type="error" showIcon message="Couldn't load the library status" description={error}/>;
  else if (problem) content = <Alert type={problem.state === "failed" ? "error" : "info"} showIcon message={problem.title} description={problem.reason}/>;
  else if (status) {
    const {apps} = statusView(status), shared = {status, access: {...access, refresh: onChanged}, ...rest};
    content = <>
      <Connections downloads={status.downloads} client={rest.client} access={shared.access}/>
      <Instances {...shared}/>
      {apps?.length > 0 && <section className="al-panel" data-section="apps"><h3><ApiOutlined/>Apps using the default artwork</h3>
        <ul>{apps.map(({name, state, label}) => <li key={name}>{name} <span className="al-state" data-state={state}>{label}</span></li>)}</ul></section>}
    </>;
  }
  return <div className="al-overview" role="region" aria-label="Library status" aria-busy={!status && !error}>{content}</div>;
}
