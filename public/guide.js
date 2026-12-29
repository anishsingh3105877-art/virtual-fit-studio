// Each message follows the language order below.
const guideLanguages = ["en", "hi", "pa", "ur"];
const guideMessages = {
  language: ["Change language","भाषा बदलें","ਭਾਸ਼ਾ ਬਦਲੋ","زبان بدلیں"],
  close: ["Close dialog","विंडो बंद करें","ਵਿੰਡੋ ਬੰਦ ਕਰੋ","ونڈو بند کریں"],
  guideTitle: ["How to generate a try-on image","ट्राई-ऑन तस्वीर कैसे बनाएँ","ਟ੍ਰਾਈ-ਆਨ ਤਸਵੀਰ ਕਿਵੇਂ ਬਣਾਈਏ","ٹرائی آن تصویر کیسے بنائیں"],
  guideKey: ["Connect your Gemini key","अपनी Gemini कुंजी जोड़ें","ਆਪਣੀ Gemini ਕੁੰਜੀ ਜੋੜੋ","اپنی Gemini کلید جوڑیں"],
  guideKeyBody: ["Paste your Gemini API key in the welcome popup or open Manage API key. Choose Sign in & save key or Verify & save key.","स्वागत पॉपअप में अपनी Gemini API कुंजी पेस्ट करें या ‘Manage API key’ खोलें। फिर ‘Sign in & save key’ या ‘Verify & save key’ चुनें।","ਸਵਾਗਤੀ ਪੌਪਅੱਪ ਵਿੱਚ ਆਪਣੀ Gemini API ਕੁੰਜੀ ਪੇਸਟ ਕਰੋ ਜਾਂ ‘Manage API key’ ਖੋਲ੍ਹੋ। ਫਿਰ ‘Sign in & save key’ ਜਾਂ ‘Verify & save key’ ਚੁਣੋ।","ابتدائی پاپ اَپ میں اپنی Gemini API کلید پیسٹ کریں یا ‘Manage API key’ کھولیں۔ پھر ‘Sign in & save key’ یا ‘Verify & save key’ منتخب کریں۔"],
  guideMode: ["Choose what to try on","तय करें कि क्या आज़माना है","ਚੁਣੋ ਕਿ ਕੀ ਅਜ਼ਮਾਉਣਾ ਹੈ","منتخب کریں کیا آزمانا ہے"],
  guideModeBody: ["Pick Top wear, Bottom wear, or Full outfit. The studio will show the garment photos needed for that choice.","ऊपर के कपड़े के लिए ‘Top wear’, नीचे के लिए ‘Bottom wear’ या पूरे पहनावे के लिए ‘Full outfit’ चुनें। स्टूडियो ज़रूरी तस्वीरों के लिए जगह दिखाएगा।","ਉੱਪਰਲੇ ਕੱਪੜੇ ਲਈ ‘Top wear’, ਹੇਠਲੇ ਲਈ ‘Bottom wear’ ਜਾਂ ਪੂਰੇ ਪਹਿਰਾਵੇ ਲਈ ‘Full outfit’ ਚੁਣੋ। ਸਟੂਡੀਓ ਲੋੜੀਂਦੀਆਂ ਫ਼ੋਟੋਆਂ ਲਈ ਥਾਂ ਦਿਖਾਏਗਾ।","اوپر کے لباس کے لیے ‘Top wear’، نیچے کے لیے ‘Bottom wear’ یا مکمل لباس کے لیے ‘Full outfit’ منتخب کریں۔ اسٹوڈیو مطلوبہ تصاویر شامل کرنے کی جگہ دکھائے گا۔"],
  guidePhotos: ["Upload your photos","अपनी तस्वीरें अपलोड करें","ਆਪਣੀਆਂ ਫ਼ੋਟੋਆਂ ਅੱਪਲੋਡ ਕਰੋ","اپنی تصاویر اپ لوڈ کریں"],
  guidePhotosBody: ["Add a clear photo of an adult and a separate photo of each required garment. Use photos you have permission to use. Each file must be 10 MB or smaller.","किसी वयस्क की साफ़ तस्वीर और हर ज़रूरी कपड़े की अलग तस्वीर जोड़ें। वही तस्वीरें इस्तेमाल करें जिनकी आपको अनुमति है। हर फ़ाइल 10 MB या उससे छोटी होनी चाहिए।","ਕਿਸੇ ਬਾਲਗ ਦੀ ਸਾਫ਼ ਫ਼ੋਟੋ ਅਤੇ ਹਰ ਲੋੜੀਂਦੇ ਕੱਪੜੇ ਦੀ ਵੱਖਰੀ ਫ਼ੋਟੋ ਜੋੜੋ। ਉਹੀ ਫ਼ੋਟੋਆਂ ਵਰਤੋ ਜਿਨ੍ਹਾਂ ਦੀ ਤੁਹਾਨੂੰ ਇਜਾਜ਼ਤ ਹੈ। ਹਰ ਫ਼ਾਈਲ 10 MB ਜਾਂ ਘੱਟ ਹੋਣੀ ਚਾਹੀਦੀ ਹੈ।","کسی بالغ کی صاف تصویر اور ہر ضروری لباس کی الگ تصویر شامل کریں۔ صرف وہ تصاویر استعمال کریں جن کی اجازت ہو۔ ہر فائل 10 MB یا اس سے کم ہونی چاہیے۔"],
  guideSettings: ["Adjust the settings if you like","चाहें तो सेटिंग बदलें","ਚਾਹੋ ਤਾਂ ਸੈਟਿੰਗਾਂ ਬਦਲੋ","چاہیں تو ترتیبات بدلیں"],
  guideSettingsBody: ["Open Customize your look to change the aspect ratio or resolution, or describe the lighting or background you want. You can also keep the defaults.","अनुपात या रिज़ॉल्यूशन बदलने या मनचाही रोशनी या बैकग्राउंड बताने के लिए ‘Customize your look’ खोलें। आप डिफ़ॉल्ट सेटिंग भी रख सकते हैं।","ਅਨੁਪਾਤ ਜਾਂ ਰੈਜ਼ੋਲਿਊਸ਼ਨ ਬਦਲਣ ਲਈ, ਜਾਂ ਆਪਣੀ ਪਸੰਦ ਦੀ ਰੌਸ਼ਨੀ ਜਾਂ ਪਿਛੋਕੜ ਦੱਸਣ ਲਈ ‘Customize your look’ ਖੋਲ੍ਹੋ। ਤੁਸੀਂ ਮੂਲ ਸੈਟਿੰਗਾਂ ਵੀ ਰੱਖ ਸਕਦੇ ਹੋ।","تناسب یا ریزولوشن بدلنے، یا اپنی پسند کی روشنی اور پس منظر بتانے کے لیے ‘Customize your look’ کھولیں۔ آپ موجودہ ترتیبات بھی رکھ سکتے ہیں۔"],
  guideGenerate: ["Generate and download","तस्वीर बनाएँ और डाउनलोड करें","ਤਸਵੀਰ ਬਣਾਓ ਅਤੇ ਡਾਊਨਲੋਡ ਕਰੋ","تصویر بنائیں اور ڈاؤن لوڈ کریں"],
  guideGenerateBody: ["Choose Generate look and wait for the result in Preview. Choose Download to save it. You can change the photos or settings and generate again.","‘Generate look’ चुनें और ‘Preview’ में नतीजे का इंतज़ार करें। सहेजने के लिए ‘Download’ चुनें। तस्वीरें या सेटिंग बदलकर आप फिर से लुक बना सकते हैं।","‘Generate look’ ਚੁਣੋ ਅਤੇ ‘Preview’ ਵਿੱਚ ਨਤੀਜੇ ਦੀ ਉਡੀਕ ਕਰੋ। ਸੰਭਾਲਣ ਲਈ ‘Download’ ਚੁਣੋ। ਫ਼ੋਟੋਆਂ ਜਾਂ ਸੈਟਿੰਗਾਂ ਬਦਲ ਕੇ ਤੁਸੀਂ ਮੁੜ ਲੁੱਕ ਬਣਾ ਸਕਦੇ ਹੋ।","‘Generate look’ منتخب کریں اور ‘Preview’ میں نتیجے کا انتظار کریں۔ محفوظ کرنے کے لیے ‘Download’ منتخب کریں۔ تصاویر یا ترتیبات بدل کر دوبارہ انداز بنا سکتے ہیں۔"],
  guideDone: ["Got it","समझ गया","ਸਮਝ ਆ ਗਿਆ","سمجھ آگیا"]
};

const guideDialog = document.querySelector("#guide-dialog");
const guideLanguage = document.querySelector("#guide-language");
const guideStorageKey = "virtual-fit-guide-language";

function renderGuide(language) {
  const index = guideLanguages.indexOf(language);
  guideDialog.lang = language;
  guideDialog.dir = language === "ur" ? "rtl" : "ltr";
  for (const element of guideDialog.querySelectorAll("[data-text]")) {
    element.textContent = guideMessages[element.dataset.text][index];
  }
  guideDialog.querySelector(".dialog-close").setAttribute("aria-label", guideMessages.close[index]);
}

try {
  const saved = localStorage.getItem(guideStorageKey) ?? localStorage.getItem("virtual-fit-language");
  if (guideLanguages.includes(saved)) guideLanguage.value = saved;
} catch {
  // The guide remains available when browser storage is unavailable.
}

renderGuide(guideLanguage.value);
guideLanguage.addEventListener("change", () => {
  renderGuide(guideLanguage.value);
  try {
    localStorage.setItem(guideStorageKey, guideLanguage.value);
  } catch {
    // The selected language still applies while this page is open.
  }
});

document.querySelector("#guide-button").addEventListener("click", () => guideDialog.showModal());
