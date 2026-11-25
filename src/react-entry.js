/** 浏览器入口：把 React 与 ReactDOM 挂到 window 上。 */
import * as React from 'react'
import * as ReactDOMClient from 'react-dom/client'

window.React = React
window.ReactDOM = {
  ...ReactDOMClient,
  // client.js 可能调用 ReactDOM.render（旧 API），给个兼容包装
  render: (element, container) => {
    const root = ReactDOMClient.createRoot(container)
    root.render(element)
    return root
  },
}
