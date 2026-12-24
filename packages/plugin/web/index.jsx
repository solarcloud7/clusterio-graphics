import {useAccount} from "@clusterio/web_ui";
import {ArtworkChangedEvent, ArtworkRequest, ClientDownloadRequest, LibraryStatusEvent, LibraryStatusRequest} from "../index.js";
import {artworkClient} from "./artwork.js";
import {ArtworkBrowser} from "./artwork-browser.jsx";
import {subscriber} from "./changes.js";
import {libraryStatusClient} from "./status.js";

const listings = ["core.instance.list", "core.instance.subscribe", "core.mod_pack.list", "core.mod_pack.subscribe"];

// Viewers who can only browse never ask for the status.
function Page({client, statusClient, artworkEvents, statusEvents}) {
  const account = useAccount();
  const canList = listings.every(permission => account.hasPermission(permission));
  const canSeeStatus = account.hasPermission(LibraryStatusRequest.permission);
  return <ArtworkBrowser client={client} access={{canList, canBrowse: account.hasPermission(ArtworkRequest.permission),
    canManage: account.hasPermission(ClientDownloadRequest.permission),
    canConfigure: account.hasPermission("core.controller.update_config"),
    canSelect: canList && account.hasPermission("core.controller.update_config")}}
    statusClient={canSeeStatus ? statusClient : undefined} statusEvents={canSeeStatus ? statusEvents : undefined} artworkEvents={artworkEvents}/>;
}

export default async function setup({control, plugin}) {
  const client = artworkClient(control), statusClient = libraryStatusClient(control);
  const artworkEvents = subscriber(control, ArtworkChangedEvent), statusEvents = subscriber(control, LibraryStatusEvent);
  control.hooks.pages.attach(plugin.name, () => [{
    path: "/asset-library", sidebarName: "Asset Library", permission: "asset_library.browse",
    content: <Page client={client} statusClient={statusClient} artworkEvents={artworkEvents} statusEvents={statusEvents}/>,
  }]);
}
