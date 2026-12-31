// Drive the unmodified import control offline, in a new ephemeral browser context.
const { chromium } = require("playwright");
const { pathToFileURL } = require("node:url");
const { homedir } = require("node:os");
(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ offline: true, serviceWorkers: "block" });
    const url = pathToFileURL(homedir() + "/.brainstem/src/rapp_brainstem/index.html").href;
    await page.route("**/*", route => route.request().url() === url ? route.continue() : route.abort());
    await page.goto(url);
    await page.locator("#chat-import").setInputFiles(process.argv[2]);
    await page.locator("#chat").getByText(`Imported ${process.argv[3]} turns from`, {exact:false}).last().waitFor({timeout:60000});
    console.log("Grail import accepted", process.argv[3], "turns");
  } finally { await browser.close(); }
})().catch(error => { console.error(error.name, "Grail import failed"); process.exitCode = 1; });
