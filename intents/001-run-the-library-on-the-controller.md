# Run the library on the controller

Status: Doing

An administrator installs one plugin. The library then runs beside the controller, with no second container, address or shared password.

## Done when

- [x] The plugin starts the library in its own low-priority process
- [x] It starts again after a crash or a killed controller
- [ ] It stops with the controller
- [x] Published artwork stays valid while it restarts
- [x] A full artwork run works inside the controller's Docker image
- [ ] An external library still works for anyone who sets its address

## Decisions

- The controller was chosen over a game host. Its game files have one purpose, no game server has to stop, and finished artwork is already where the pages need it.
- Clusterio's own Export data is out of scope.
