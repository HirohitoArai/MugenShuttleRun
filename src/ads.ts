// 広告（AdMob バナー）。ネイティブアプリ（Capacitor）でのみ初期化し、Web では何もしない。
// 本番バナーユニット ID（AdMob 登録済み、2026-11-15 差し替え）。
const BANNER_ID = 'ca-app-pub-1489760531421211/3893960547';

export async function initAds(): Promise<void> {
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (!Capacitor.isNativePlatform()) return;
    const { AdMob, BannerAdSize, BannerAdPosition } = await import('@capacitor-community/admob');
    await AdMob.initialize({});
    // バナーに画面下部を隠されないよう、余白を足してから表示する
    document.body.classList.add('native-ads');
    await AdMob.showBanner({
      adId: BANNER_ID,
      adSize: BannerAdSize.ADAPTIVE_BANNER,
      position: BannerAdPosition.BOTTOM_CENTER,
      margin: 0,
      isTesting: false,
    });
  } catch {
    // 広告が初期化できなくてもアプリ本体は動かす
  }
}
