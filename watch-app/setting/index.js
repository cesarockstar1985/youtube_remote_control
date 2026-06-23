AppSettingsPage({
  state: {
    pairingCode: '',
    props: {}
  },
  build(props) {
    this.state.props = props
    this.state.pairingCode = props.settingsStorage.getItem('pairingCode') || ''

    return View(
      {
        style: {
          padding: '16px 20px'
        }
      },
      [
        TextInput({
          label: 'Codigo de pareo (TV: YouTube > Ajustes > Vincular con codigo de TV)',
          value: this.state.pairingCode,
          maxLength: 20,
          onChange: (val) => {
            this.state.pairingCode = val
            props.settingsStorage.setItem('pairingCode', val)
          }
        })
      ]
    )
  }
})
