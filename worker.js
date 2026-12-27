// Compares two videos away from the page, so several pairs can run at once.
importScripts("core.js");

onmessage = async ({ data }) => {
  const { a, b, sensitivity, shortest } = data;
  postMessage(await SceneTwice.compare(a, b, sensitivity, shortest));
};
