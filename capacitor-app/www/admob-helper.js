/**
 * 운세로또 — Google AdMob 연동 도우미
 * Capacitor 9 / @capacitor-community/admob 9 기준 · 빌드 도구 없이 <script> 로 동작
 *
 * 하는 일
 *  1) 앱 시작 시 광고 SDK 초기화 + (필요한 지역이면) UMP 동의 화면
 *  2) 화면 아래 적응형 배너 1개 — 시트(팝업)가 열리면 잠시 숨김
 *  3) '5게임 뽑기'를 5번 뽑을 때마다 전면 광고 (60초 간격, 첫 뽑기부터 카운트)
 *  4) 웹 브라우저(개발 미리보기)에서는 아무 것도 하지 않음
 *
 * 설정은 아래 CONFIG 만 고치면 됩니다.
 *  - 광고 단위 ID 는 AdMob 에서 발급받은 실제 ID 가 이미 들어 있습니다(2026-12-07).
 *  - 지금은 테스트 빌드 검증을 위해 useTestAds: true 입니다.
 *  - 출시 직전에 useTestAds 를 false 로만 바꾸면 실제 광고가 나갑니다.
 */
(function () {
  'use strict';

  var CONFIG = {
    // AdMob(happpymind@gmail.com) > 앱 '운세로또 - 내 운세를 믿어보자' > 광고 단위에서 발급된 실제 ID
    bannerAdId: 'ca-app-pub-2286119329834359/8733219647',        // 하단 배너
    interstitialAdId: 'ca-app-pub-2286119329834359/4980183605',  // 번호 뽑기 전면 광고

    // true 면 항상 테스트 광고로 뜹니다.
    // TODO(출시 직전): 아래 값을 false 로 바꾸세요. 이 한 줄만 바꾸면 됩니다.
    //   - false 로 두지 않으면 스토어에 올린 앱에서도 테스트 광고만 나갑니다.
    //   - false 로 바꾼 뒤 실제 광고는 '딱 한 번'만 확인하세요.
    //     실제 광고를 반복 클릭하면 무효 트래픽으로 AdMob 계정이 정지될 수 있습니다.
    useTestAds: true,

    // 전면 광고: 뽑기 몇 번마다 보여 줄지 / 최소 간격(ms)
    //  - '마지막 광고 이후 뽑기 횟수'가 interstitialEvery 에 닿으면 노출합니다.
    //  - 쿨다운(60초)이 아직 안 지나 스킵되면 횟수는 그대로 두었다가,
    //    60초가 지난 다음 뽑기에서 바로 뜹니다(5회를 다시 채울 필요 없음).
    interstitialEvery: 5,
    interstitialCooldownMs: 60 * 1000,
    // 번호가 다 뽑힌 뒤에 광고가 뜨도록 잠깐 기다립니다(ms)
    interstitialDelayMs: 1700,

    // 전면 광고를 처음 몇 번의 뽑기에서는 보여 주지 않을지 (0 = 첫 뽑기부터 카운트)
    skipFirstDraws: 0
  };

  var state = {
    initialized: false,
    bannerVisible: false,
    readyInterstitial: false,
    preparing: false,
    lastInterstitialAt: 0,
    draws: 0,             // 총 뽑기 횟수(로그용)
    drawsSinceLastAd: 0,  // 마지막 전면 광고 이후 뽑기 횟수
    showingInterstitial: false,
    sheetOpen: false
  };

  function log() {
    if (window.console && console.log) {
      console.log.apply(console, ['[ads]'].concat([].slice.call(arguments)));
    }
  }

  function isNative() {
    return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  }

  function admob() {
    return (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AdMob) || null;
  }

  function setBannerSpace(px) {
    document.documentElement.style.setProperty('--ad-banner-height', Math.max(0, Math.round(px)) + 'px');
    document.body.classList.toggle('ad-banner', px > 0);
  }

  async function showBanner() {
    var AdMob = admob();
    if (!AdMob) return;
    try {
      await AdMob.showBanner({
        adId: CONFIG.bannerAdId,
        adSize: 'ADAPTIVE_BANNER',
        position: 'BOTTOM_CENTER',
        margin: 0,
        isTesting: CONFIG.useTestAds
      });
      state.bannerVisible = true;
      try {
        var size = await AdMob.getBannerSize();
        if (size && size.height) {
          // dp 값이지만 CSS px 와 거의 같아 그대로 여백으로 씁니다.
          setBannerSpace(size.height);
        }
      } catch (e) { log('getBannerSize', e); }
      try {
        // 화면 폭·회전이 바뀌면 배너 높이도 달라집니다.
        await AdMob.addListener('bannerAdSizeChanged', function (info) {
          if (info && info.height) setBannerSpace(info.height);
        });
      } catch (e) { log('bannerAdSizeChanged', e); }
    } catch (e) {
      log('showBanner', e);
    }
  }

  async function hideBanner() {
    var AdMob = admob();
    if (!AdMob || !state.bannerVisible) return;
    try {
      await AdMob.hideBanner();
    } catch (e) { log('hideBanner', e); }
  }

  async function resumeBanner() {
    var AdMob = admob();
    if (!AdMob) return;
    try {
      await AdMob.resumeBanner();
    } catch (e) {
      // 아직 배너가 없으면 새로 띄웁니다.
      showBanner();
    }
  }

  async function prepareInterstitial() {
    var AdMob = admob();
    if (!AdMob || state.preparing) return;
    state.preparing = true;
    try {
      await AdMob.prepareInterstitial({
        adId: CONFIG.interstitialAdId,
        isTesting: CONFIG.useTestAds
      });
      state.readyInterstitial = true;
    } catch (e) {
      state.readyInterstitial = false;
      log('prepareInterstitial', e);
    } finally {
      state.preparing = false;
    }
  }

  async function showInterstitialIfReady() {
    var AdMob = admob();
    if (!AdMob) return;
    // 아직 뽑기 횟수가 모자라면 아무 것도 하지 않습니다.
    if (state.drawsSinceLastAd < CONFIG.interstitialEvery) return;
    if (state.showingInterstitial) return;
    if (!state.readyInterstitial) {
      prepareInterstitial();
      return;
    }
    // 쿨다운이 아직 안 지났으면 스킵 — 횟수는 그대로 두어 60초 뒤 첫 뽑기에 바로 뜹니다.
    if (Date.now() - state.lastInterstitialAt < CONFIG.interstitialCooldownMs) return;
    state.showingInterstitial = true;
    try {
      await AdMob.showInterstitial();
      state.lastInterstitialAt = Date.now();
      state.readyInterstitial = false;
      state.drawsSinceLastAd = 0;
      // 다음 광고를 미리 준비해 둡니다.
      setTimeout(prepareInterstitial, 1500);
    } catch (e) {
      // 실패하면 횟수를 남겨 두어 다음 뽑기에서 다시 시도합니다.
      state.readyInterstitial = false;
      log('showInterstitial', e);
      prepareInterstitial();
    } finally {
      state.showingInterstitial = false;
    }
  }

  function wireDrawTrigger() {
    // 앱의 '뽑기' 버튼(메인 카드·상세 시트)을 감싸서 클릭 수를 셉니다.
    document.addEventListener('click', function (e) {
      var target = e.target;
      var btn = target && target.closest ? target.closest('#drawBtn, #dsDrawBtn') : null;
      if (!btn) return;
      state.draws += 1;
      if (state.draws <= CONFIG.skipFirstDraws) return;
      // 마지막 광고 이후 뽑기 횟수를 셉니다(나머지 연산 대신 카운터).
      state.drawsSinceLastAd += 1;
      if (state.drawsSinceLastAd < CONFIG.interstitialEvery) return;
      // 번호가 다 나온 뒤에 광고가 뜨도록 잠깐 기다립니다.
      setTimeout(showInterstitialIfReady, CONFIG.interstitialDelayMs);
    }, true);
  }

  function wireSheetWatcher() {
    // 시트가 열리면 배너를 잠시 숨겨 시트 내용을 가리지 않게 합니다.
    var sync = function () {
      var open = !!document.querySelector('.sheet-wrap.on');
      if (open === state.sheetOpen) return;
      state.sheetOpen = open;
      if (open) hideBanner();
      else resumeBanner();
    };
    var observer = new MutationObserver(sync);
    var sheets = document.querySelectorAll('.sheet-wrap');
    for (var i = 0; i < sheets.length; i++) {
      observer.observe(sheets[i], { attributes: true, attributeFilter: ['class'] });
    }
  }

  async function init() {
    if (!isNative() || state.initialized) return;
    var AdMob = admob();
    if (!AdMob) {
      log('AdMob 플러그인을 찾지 못했습니다. npx cap sync android 를 실행했는지 확인하세요.');
      return;
    }
    state.initialized = true;

    try {
      await AdMob.initialize({ initializeForTesting: CONFIG.useTestAds });
    } catch (e) {
      log('initialize', e);
      return;
    }

    var canShowAds = true;
    try {
      var info = await AdMob.requestConsentInfo();
      if (info && info.status === 'REQUIRED' && info.isConsentFormAvailable) {
        info = await AdMob.showConsentForm();
      }
      if (info && info.canRequestAds === false) canShowAds = false;
    } catch (e) {
      log('consent', e);
    }

    if (canShowAds) {
      await showBanner();
      prepareInterstitial();
      wireDrawTrigger();
      wireSheetWatcher();
    }
  }

  window.YLottoAds = {
    init: init,
    showBanner: showBanner,
    hideBanner: hideBanner,
    showInterstitial: showInterstitialIfReady
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
