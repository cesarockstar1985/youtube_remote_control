import './shared/device-polyfill'
import { MessageBuilder } from './shared/message'

App({
  globalData: {
    messageBuilder: null
  },
  onCreate() {
    console.log('app on create invoke')
    const appId = hmApp.packageInfo().appId
    this.globalData.messageBuilder = new MessageBuilder({ appId })
    this.globalData.messageBuilder.connect()
  },

  onDestroy() {
    console.log('app on destroy invoke')
    this.globalData.messageBuilder.disConnect()
  }
})
