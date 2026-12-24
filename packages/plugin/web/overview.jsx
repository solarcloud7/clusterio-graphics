import {Alert, Spin} from "antd";
import {ApiOutlined} from "@ant-design/icons";
import {Connections} from "./connections.jsx";
import {Instances} from "./instances.jsx";
import {statusView} from "./status-view.js";

export function Overview({state: {status: latest, shown: status, error}, ...rest}) {
  const problem = latest && statusView(latest).problem;
  let notice, content;
  if (error) notice = <Alert type="error" showIcon message="Couldn't load the library status" description={error}/>;
  else if (problem) notice = <Alert type={problem.state === "failed" ? "error" : "info"} showIcon message={problem.title} description={problem.reason}/>;
  if (status) {
    const {apps} = statusView(status), shared = {status, ...rest};
    content = <>
      <Connections downloads={status.downloads} client={rest.client} access={rest.access}/>
      <Instances {...shared}/>
      {apps?.length > 0 && <section className="al-panel" data-section="apps"><h3><ApiOutlined/>Apps using the default artwork</h3>
        <ul>{apps.map(({name, state, label}) => <li key={name}>{name} <span className="al-state" data-state={state}>{label}</span></li>)}</ul></section>}
    </>;
  }
  return <div className="al-overview" role="region" aria-label="Library status" aria-busy={!latest && !error}>{notice}{content}{!notice && !content && <Spin/>}</div>;
}
