/**
 * Preload：只暴露必要的最小桥。
 *
 * 前端（client.js）的「选择工作区 / 新建工作区」需要原生目录对话框，
 * 它通过 G.ctx.get('uiWorkspace').pickDirectory() 调用；宿主那边会转到
 * window.__pickDirectory。这里把它桥到主进程 IPC。
 *
 * 保持 contextIsolation: true，不暴露 node 能力给页面。
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('__pickDirectory', async () => {
  try {
    return await ipcRenderer.invoke('codebuddy:pickDirectory')
  } catch {
    return null
  }
})
