// Loaded into each server process: if the main window is killed, stop too, so the next start finds its ports free.
if (process.channel) {
  process.on("disconnect", () => process.exit(0));
  process.channel.unref();
}
