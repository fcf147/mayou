G.SshPanel = function SshPanel(props) {
  const t = G.useT()
  const [state, setState] = useState({ status: 'loading', hosts: [], error: '' })
  // 新增/编辑表单：null 表示不显示
  const [form, setForm] = useState(null)
  // 正在连接/需要密码的主机
  const [auth, setAuth] = useState({ alias: '', password: '', busy: false, error: '' })

  const refresh = useCallback(async () => {
    setState((current) => ({ ...current, status: 'loading', error: '' }))
    try {
      const value = await G.api('ssh.hosts', {})
      setState({ status: 'ready', hosts: value.hosts ?? [], error: '' })
    } catch (error) {
      setState({ status: 'error', hosts: [], error: G.errorText(error) })
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh, props.refreshToken])

  const emptyForm = () => ({ alias: '', host: '', port: '22', user: 'root', password: '', remember: true, busy: false, error: '' })

  const saveHost = useCallback(async () => {
    const f = form
    if (f === null) return
    if (f.host.trim() === '') { setForm({ ...f, error: '请填写主机地址' }); return }
    setForm({ ...f, busy: true, error: '' })
    try {
      await G.api('ssh.save', {
        alias: f.alias.trim() !== '' ? f.alias.trim() : f.host.trim(),
        host: f.host.trim(),
        port: Number(f.port) || 22,
        user: f.user.trim(),
        authType: 'password',
        password: f.password,
        remember: f.remember === true,
      })
      setForm(null)
      await refresh()
    } catch (error) {
      setForm({ ...f, busy: false, error: G.errorText(error) })
    }
  }, [form, refresh])

  const removeHost = useCallback(async (alias) => {
    try {
      await G.api('ssh.remove', { alias })
      await refresh()
    } catch (error) {
      setState((c) => ({ ...c, error: G.errorText(error) }))
    }
  }, [refresh])

  /* 点主机：先用已存凭据连；认证失败再让用户输密码 */
  const beginConnect = useCallback(async (alias) => {
    if (typeof props.onConnect !== 'function') return
    setAuth({ alias, password: '', busy: true, error: '' })
    try {
      const outcome = await props.onConnect(alias, {})
      if (outcome !== undefined && outcome !== null && outcome.needsPassword === true) {
        setAuth({ alias, password: '', busy: false, error: '需要密码' })
        return
      }
      setAuth({ alias: '', password: '', busy: false, error: '' })
    } catch (error) {
      setAuth({ alias, password: '', busy: false, error: G.errorText(error) })
    }
  }, [props])

  const submitPassword = useCallback(async (alias) => {
    if (typeof props.onConnect !== 'function') return
    if (auth.password === '') { setAuth((c) => ({ ...c, error: '请输入密码' })); return }
    setAuth((c) => ({ ...c, busy: true, error: '' }))
    try {
      const outcome = await props.onConnect(alias, { password: auth.password })
      if (outcome !== undefined && outcome !== null && outcome.needsPassword === true) {
        setAuth((c) => ({ ...c, busy: false, error: '认证失败，请检查密码' }))
        return
      }
      setAuth({ alias: '', password: '', busy: false, error: '' })
    } catch (error) {
      setAuth((c) => ({ ...c, busy: false, error: G.errorText(error) }))
    }
  }, [auth.password, props])

  const input = (value, onChange, extra = {}) => h('input', {
    className: 'gufa-input',
    value,
    onChange: (event) => onChange(event.target.value),
    style: { minWidth: 0 },
    ...extra,
  })

  return h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } },
    h(
      'div',
      { className: 'gufa-panel-head' },
      h('span', { className: 'gufa-panel-head-title' }, t('ssh.hosts')),
      h(G.IconButton, {
        title: '添加主机',
        onClick: () => setForm(form === null ? emptyForm() : null),
      }, h(G.Icon, { name: 'plus', size: 13 })),
      h(G.IconButton, { title: t('ssh.refresh'), onClick: () => void refresh() }, h(G.Icon, { name: 'refresh', size: 13 })),
    ),
    h(
      'div',
      { className: 'gufa-panel-body gufa-scroll' },
      state.error !== '' ? h('div', { className: 'gufa-error-banner' }, state.error) : null,

      /* 新增主机表单 */
      form !== null
        ? h(
            'div',
            { style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: 6, borderBottom: '1px solid var(--gufa-border)' } },
            h('div', { className: 'gufa-hint' }, '添加 SSH 主机'),
            input(form.alias, (v) => setForm({ ...form, alias: v }), { placeholder: '别名（可留空，默认用主机地址）' }),
            input(form.host, (v) => setForm({ ...form, host: v }), { placeholder: '主机地址，如 192.168.1.10' }),
            h('div', { style: { display: 'flex', gap: 6 } },
              input(form.user, (v) => setForm({ ...form, user: v }), { placeholder: '用户名', style: { flex: '1 1 auto', minWidth: 0 } }),
              input(form.port, (v) => setForm({ ...form, port: v }), { placeholder: '端口', style: { width: '72px', flex: '0 0 auto' } }),
            ),
            input(form.password, (v) => setForm({ ...form, password: v }), { type: 'password', placeholder: '密码（可留空，连接时再输入）' }),
            h('label', { className: 'gufa-hint', style: { display: 'flex', alignItems: 'center', gap: 6 } },
              h('input', {
                type: 'checkbox',
                checked: form.remember === true,
                onChange: (event) => setForm({ ...form, remember: event.target.checked }),
              }),
              '记住密码（本地加密保存）',
            ),
            form.error !== '' ? h('div', { className: 'gufa-error-banner' }, form.error) : null,
            h('div', { style: { display: 'flex', gap: 6, justifyContent: 'flex-end' } },
              h(G.Button, { onClick: () => setForm(null) }, '取消'),
              h(G.Button, { primary: true, onClick: () => void saveHost() }, form.busy ? '保存中…' : '保存'),
            ),
          )
        : null,

      /* 主机列表 */
      state.status === 'loading'
        ? h(G.Empty, { title: t('common.loading') })
        : state.hosts.length === 0
          ? h(G.Empty, {
              icon: 'server',
              title: '还没有 SSH 主机',
              hint: '点右上角 + 添加；主机信息保存在本程序内，不使用系统 SSH 配置',
            })
          : h(
              'div',
              { style: { padding: '6px 6px', display: 'flex', flexDirection: 'column', gap: 1 } },
              ...state.hosts.map((host) => {
                const expanded = auth.alias === host.alias
                const label = `${host.user ? `${host.user}@` : ''}${host.host}${host.port && host.port !== 22 ? `:${host.port}` : ''}`
                return h(
                  'div',
                  { key: host.alias },
                  h(
                    'div',
                    {
                      className: 'gufa-ssh-host',
                      title: '点击连接',
                      onClick: () => { if (!auth.busy) void beginConnect(host.alias) },
                    },
                    h(G.Icon, { name: 'server', size: 14 }),
                    h('span', { className: 'gufa-ssh-alias' }, host.alias),
                    h('span', { className: 'gufa-ssh-hostname' }, label),
                    auth.busy && expanded ? h(G.Spinner) : h(G.Icon, { name: 'arrow-right', size: 13 }),
                  ),
                  expanded && !auth.busy
                    ? h(
                        'div',
                        { style: { display: 'flex', gap: 6, padding: '4px 8px 8px', alignItems: 'center' } },
                        h('input', {
                          className: 'gufa-input',
                          type: 'password',
                          autoFocus: true,
                          placeholder: `${host.user || 'root'}@${host.host} 密码`,
                          value: auth.password,
                          onChange: (event) => setAuth((c) => ({ ...c, password: event.target.value })),
                          onKeyDown: (event) => {
                            if (event.key === 'Enter') { event.preventDefault(); void submitPassword(host.alias) }
                            if (event.key === 'Escape') setAuth({ alias: '', password: '', busy: false, error: '' })
                          },
                          style: { flex: '1 1 auto', minWidth: 0 },
                        }),
                        h(G.Button, { primary: true, onClick: () => void submitPassword(host.alias) }, t('ssh.connect')),
                        h(G.IconButton, {
                          title: '删除该主机',
                          onClick: () => void removeHost(host.alias),
                        }, h(G.Icon, { name: 'trash', size: 13 })),
                      )
                    : null,
                  expanded && auth.error !== ''
                    ? h('div', { className: 'gufa-error-banner', style: { margin: '0 8px 6px' } }, auth.error)
                    : null,
                )
              }),
            ),
    ),
  )
}

