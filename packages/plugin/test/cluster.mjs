import {Address, Link, Message, PermissionError, SubscriptionController, SubscriptionRequest, VirtualConnector, registerPluginMessages} from "@clusterio/lib";
import {LibraryStatusRequest, plugin} from "../index.js";

registerPluginMessages([plugin]);

// Messages travel as text, as they do between a browser and the controller.
class Wire extends VirtualConnector {
  send(message) { this.other.emit("message", Message.fromJSON(JSON.parse(JSON.stringify(message)))); }
}

const everything = plugin.permissions.map(({name}) => name);

// The parts of a controller that reach a page: Clusterio's real links and subscriptions, and its permission check.
// `denied` holds the messages for which the real controller logs "Permission denied".
export function cluster() {
  const subscriptions = new SubscriptionController(), controlConnections = new Map(), handlers = new Map(), links = [], denied = [];

  function open({permissions = everything} = {}) {
    const id = 2 + links.length;
    const [a, b] = Wire.makePair(new Address(Address.control, id), new Address(Address.controller, 0));
    const control = Object.assign(new Link(a), {accountRoles: [{id: 1, name: "Role", permissions}]}), link = new Link(b);
    const user = {checkPermission(name) { if (!["core.admin", name].some(one => permissions.includes(one))) throw new PermissionError("Permission denied"); }};
    control.validateSent = link.validateSent = true;
    link.validatePermission = (message, {Request: {permission}}) => {
      try { typeof permission === "function" ? permission(user, message) : user.checkPermission(permission); } catch (error) {
        denied.push(message.name);
        link.connector.sendResponseError(Link.errorToResponse(error, false), message.src);
        throw error;
      }
    };
    link.handle(SubscriptionRequest, (request, src, dst) => subscriptions.handleRequest(link, request, src, dst));
    for (const [type, handler] of handlers) link.handle(type, handler);
    links.push(link);
    controlConnections.set(id, {id, user});
    return {control, link, status: () => control.send(new LibraryStatusRequest({})),
      // What the controller does when a role changed.
      allow(names) {
        permissions = names;
        subscriptions.checkLinkPermissions(link, user);
      },
      // What the controller does when a tab was closed.
      close() {
        subscriptions.unsubscribeLink(link);
        controlConnections.delete(id);
      }};
  }

  return {open, denied, handlers, controller: {subscriptions, wsServer: {controlConnections},
    handle(type, handler) {
      handlers.set(type, handler);
      for (const link of links) link.handle(type, handler);
    }}};
}
