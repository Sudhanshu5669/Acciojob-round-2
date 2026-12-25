import type { Slot } from "../tms/types.js";
import type { DateProblem } from "./calendar.js";
import type { Language } from "./understand.js";

/**
 * Everything the agent can say. There is no free text from the AI, so it can't promise a
 * refund, invent a delivery time or be talked into anything.
 */
export interface Phrases {
  hello(name: string | null): string;
  opening: Record<string, (brand: string, item: string) => string>;
  stopHint: string;
  slot: Record<Slot, string>;
  askSlot: string;
  askSlotTime(day: string): string;
  askSlotDay(slot: string): string;
  askAddress: string;
  askLine1: string;
  askLandmark: string;
  askPincode: string;
  askCity: string;
  badPincode(pincode: string): string;
  unservedPincode(pincode: string): string;
  badDate: Record<DateProblem, (day: string) => string>;
  confirm(lines: string[]): string;
  line: { delivery(day: string, slot: string): string; address(address: string): string; prepaid: string };
  confirmReturn(item: string, brand: string): string;
  confirmReturnNotOrdered(item: string, brand: string): string;
  whatToChange: string;
  doneSlot(day: string, slot: string): string;
  doneAddress: string;
  donePrepaid: string;
  doneReturn: string;
  delayed: string;
  noMoneyOff: string;
  options: string;
  optionsNoOnline: string;
  noOnline: string;
  offTopic: string;
  unclear: string;
  handover: string;
  handedOver: string;
  politeClose: string;
  optedOut: string;
  reminder(brand: string, item: string): string;
  thanks: string;
  answers: {
    whichOrder(item: string, brand: string): string;
    amount(amount: string): string;
    alreadyOnline: string;
    whoAreYou(brand: string): string;
    howToPay: string;
    status: string;
  };
}

const en: Phrases = {
  hello: (name) => (name ? `Hi ${name}, ` : "Hello, "),
  opening: {
    CUSTOMER_NOT_REACHABLE: (brand, item) => `this is Dellivery about your ${brand} order (${item}). Our courier came but could not reach you. When should we come again: which day, and morning, afternoon or evening?`,
    ADDRESS_ISSUE: (brand, item) => `this is Dellivery about your ${brand} order (${item}). Our courier could not find your address. Please send your house number and street, a nearby landmark, and the pincode.`,
    FUTURE_DELIVERY_REQUESTED: (brand, item) => `this is Dellivery about your ${brand} order (${item}). You asked us to deliver it later. Which day suits you, and morning, afternoon or evening?`,
    CUSTOMER_REFUSED: (brand, item) => `this is Dellivery about your ${brand} order (${item}). It was marked as refused at the door. Would you still like it? If yes, tell us a day and time. If not, we will send it back.`,
    COD_NOT_READY: (brand, item) => `this is Dellivery about your ${brand} order (${item}). Cash was not ready when our courier came. You can pay online instead, or tell us a day and time to come again for cash.`,
  },
  stopHint: "Reply STOP to get no more messages.",
  slot: { morning: "morning", afternoon: "afternoon", evening: "evening" },
  askSlot: "When should we deliver? Tell us the day (today to 3 days ahead, not Sunday) and morning, afternoon or evening.",
  askSlotTime: (day) => `What time on ${day}: morning, afternoon or evening?`,
  askSlotDay: (slot) => `Which day should we come in the ${slot}? Today to 3 days ahead, not Sunday.`,
  askAddress: "Please send your house number and street, a nearby landmark, and the pincode.",
  askLine1: "Please send your house or flat number and street.",
  askLandmark: "What is a well-known landmark near you, such as a temple, school or shop?",
  askPincode: "What is your 6-digit pincode?",
  askCity: "Which city is this address in?",
  badPincode: (pincode) => `${pincode} is not a valid pincode. A pincode has 6 digits. Please check and send it again.`,
  unservedPincode: (pincode) => `Sorry, we do not deliver to pincode ${pincode}. Please check it, or send another address where we can deliver.`,
  badDate: {
    SUNDAY: (day) => `We do not deliver on Sundays. The nearest day is ${day}.`,
    TOO_FAR: (day) => `We can only book up to 3 days ahead. The nearest day is ${day}.`,
    PAST: (day) => `That time has already passed. The nearest day is ${day}.`,
  },
  confirm: (lines) => `Please check:\n${lines.join("\n")}\nIs this correct? Reply Yes or No.`,
  line: {
    delivery: (day, slot) => `• Delivery: ${day}, ${slot}`,
    address: (address) => `• Address: ${address}`,
    prepaid: "• Payment: online instead of cash",
  },
  confirmReturn: (item, brand) => `To confirm: you do not want this order (${item} from ${brand}), and we should send it back? Reply Yes or No.`,
  confirmReturnNotOrdered: (item, brand) => `Sorry about that. It is ${item} from ${brand}; sometimes a family member places the order. Should we send it back? Reply Yes or No.`,
  whatToChange: "No problem. What should we change?",
  doneSlot: (day, slot) => `Done. We will deliver on ${day}, in the ${slot}. Please keep your phone on.`,
  doneAddress: "Done. Your new address is saved.",
  donePrepaid: "Done. Your order is now set to online payment. You will get a payment link.",
  doneReturn: "Done. We will send this order back. Nothing more is needed from you.",
  delayed: "Thank you, we have noted this. Our system is slow right now, so we will update it shortly and message you if anything changes.",
  noMoneyOff: "Sorry, we cannot offer or promise discounts, refunds or free delivery.",
  options: "We can deliver again on a day you choose, switch you to online payment, or send the order back. Which would you like?",
  optionsNoOnline: "We can deliver again on a day you choose, or send the order back. Which would you like?",
  noOnline: "Online payment is not available for this order.",
  offTopic: "I can only help with your delivery.",
  unclear: "Sorry, I did not understand that.",
  handover: "I have asked our team to look at this. They will reply to you here.",
  handedOver: "Our team already has your request and will reply to you here.",
  politeClose: "We are sorry for the trouble. We will not trouble you further. If you need help with this delivery, reply here and our team will assist you.",
  optedOut: "You will not get any more messages from us.",
  reminder: (brand, item) => `A quick reminder about your ${brand} order (${item}). It is still waiting for your reply. After this, our team will take over.`,
  thanks: "Thank you. If anything changes, just message us here.",
  answers: {
    whichOrder: (item, brand) => `It is your order from ${brand}: ${item}.`,
    amount: (amount) => `The amount to pay is ${amount}.`,
    alreadyOnline: "This order is set to online payment, so there is no cash to pay.",
    whoAreYou: (brand) => `This is Dellivery, the courier for your ${brand} order. We will never ask for your OTP, PIN or card details here.`,
    howToPay: "If you choose online payment, you will get a payment link. Never share your PIN or OTP with anyone.",
    status: "Your parcel is with us and waiting for your reply.",
  },
};

const hinglish: Phrases = {
  hello: (name) => (name ? `Hi ${name}, ` : "Namaste, "),
  opening: {
    CUSTOMER_NOT_REACHABLE: (brand, item) => `main Dellivery se, aapke ${brand} order (${item}) ke baare mein. Courier aaya tha par aapse baat nahi ho payi. Dobara kab aayein: kaunsa din, aur subah, dopahar ya shaam?`,
    ADDRESS_ISSUE: (brand, item) => `main Dellivery se, aapke ${brand} order (${item}) ke baare mein. Courier ko aapka address nahi mila. Please ghar ka number aur gali, paas ka landmark, aur pincode bhej dijiye.`,
    FUTURE_DELIVERY_REQUESTED: (brand, item) => `main Dellivery se, aapke ${brand} order (${item}) ke baare mein. Aapne baad mein delivery ke liye kaha tha. Kaunsa din theek rahega, aur subah, dopahar ya shaam?`,
    CUSTOMER_REFUSED: (brand, item) => `main Dellivery se, aapke ${brand} order (${item}) ke baare mein. Yeh order lene se mana kiya gaya tha. Kya aapko ab bhi chahiye? Haan toh din aur time bataiye. Nahi toh hum wapas bhej denge.`,
    COD_NOT_READY: (brand, item) => `main Dellivery se, aapke ${brand} order (${item}) ke baare mein. Courier aaya tab cash ready nahi tha. Aap online pay kar sakte hain, ya cash ke liye din aur time bataiye, hum dobara aayenge.`,
  },
  stopHint: "Message band karne ke liye STOP bhejein.",
  slot: { morning: "subah", afternoon: "dopahar", evening: "shaam" },
  askSlot: "Delivery kab karein? Din bataiye (aaj se 3 din tak, Sunday nahi) aur subah, dopahar ya shaam.",
  askSlotTime: (day) => `${day} ko kis time: subah, dopahar ya shaam?`,
  askSlotDay: (slot) => `Kis din ${slot} ko aayein? Aaj se 3 din tak, Sunday nahi.`,
  askAddress: "Please ghar ka number aur gali, paas ka landmark, aur pincode bhej dijiye.",
  askLine1: "Please ghar ya flat ka number aur gali bhej dijiye.",
  askLandmark: "Aapke paas koi jaani-maani jagah bataiye, jaise mandir, school ya dukaan.",
  askPincode: "Aapka 6 digit ka pincode kya hai?",
  askCity: "Yeh address kis city mein hai?",
  badPincode: (pincode) => `${pincode} sahi pincode nahi hai. Pincode 6 digit ka hota hai. Please check karke dobara bhejiye.`,
  unservedPincode: (pincode) => `Sorry, pincode ${pincode} par hum delivery nahi karte. Please check kijiye, ya koi doosra address bhejiye.`,
  badDate: {
    SUNDAY: (day) => `Sunday ko delivery nahi hoti. Sabse paas ka din ${day} hai.`,
    TOO_FAR: (day) => `Hum sirf 3 din aage tak book kar sakte hain. Sabse paas ka din ${day} hai.`,
    PAST: (day) => `Woh time nikal chuka hai. Sabse paas ka din ${day} hai.`,
  },
  confirm: (lines) => `Please check kijiye:\n${lines.join("\n")}\nKya yeh sahi hai? Haan ya Nahi likhiye.`,
  line: {
    delivery: (day, slot) => `• Delivery: ${day}, ${slot}`,
    address: (address) => `• Address: ${address}`,
    prepaid: "• Payment: cash ki jagah online",
  },
  confirmReturn: (item, brand) => `Confirm kijiye: aapko yeh order (${brand} ka ${item}) nahi chahiye, aur hum ise wapas bhej dein? Haan ya Nahi likhiye.`,
  confirmReturnNotOrdered: (item, brand) => `Maaf kijiye. Yeh ${brand} ka ${item} hai; kabhi kabhi ghar mein koi aur order kar deta hai. Kya hum ise wapas bhej dein? Haan ya Nahi likhiye.`,
  whatToChange: "Koi baat nahi. Kya badalna hai?",
  doneSlot: (day, slot) => `Ho gaya. Delivery ${day} ko ${slot} mein hogi. Please phone on rakhiyega.`,
  doneAddress: "Ho gaya. Aapka naya address save ho gaya hai.",
  donePrepaid: "Ho gaya. Aapka order ab online payment par hai. Aapko payment link milega.",
  doneReturn: "Ho gaya. Hum yeh order wapas bhej denge. Aapko aur kuch nahi karna hai.",
  delayed: "Dhanyavaad, humne note kar liya hai. Abhi system slow hai, hum thodi der mein update kar denge aur kuch badla toh yahin batayenge.",
  noMoneyOff: "Sorry, hum discount, refund ya free delivery ka vaada nahi kar sakte.",
  options: "Hum aapke bataye din dobara aa sakte hain, online payment kar sakte hain, ya order wapas bhej sakte hain. Aap kya chahenge?",
  optionsNoOnline: "Hum aapke bataye din dobara aa sakte hain, ya order wapas bhej sakte hain. Aap kya chahenge?",
  noOnline: "Is order ke liye online payment available nahi hai.",
  offTopic: "Main sirf aapki delivery mein madad kar sakta hoon.",
  unclear: "Sorry, main samajh nahi paya.",
  handover: "Maine apni team ko bata diya hai. Woh aapko yahin reply karenge.",
  handedOver: "Aapki request hamari team ke paas hai. Woh aapko yahin reply karenge.",
  politeClose: "Aapko hui pareshani ke liye maaf kijiye. Hum aapko aur pareshan nahi karenge. Delivery mein madad chahiye ho toh yahin reply kijiye, hamari team madad karegi.",
  optedOut: "Ab aapko hamari taraf se koi message nahi aayega.",
  reminder: (brand, item) => `Aapke ${brand} order (${item}) ke liye ek reminder. Hum aapke reply ka intezaar kar rahe hain. Iske baad hamari team aage dekhegi.`,
  thanks: "Dhanyavaad. Kuch badalna ho toh yahin message kijiye.",
  answers: {
    whichOrder: (item, brand) => `Yeh aapka ${brand} ka order hai: ${item}.`,
    amount: (amount) => `Aapko ${amount} dene hain.`,
    alreadyOnline: "Yeh order online payment par hai, cash nahi dena hai.",
    whoAreYou: (brand) => `Yeh Dellivery hai, aapke ${brand} order ka courier. Hum yahan kabhi OTP, PIN ya card details nahi maangte.`,
    howToPay: "Online payment chunne par aapko payment link milega. Apna PIN ya OTP kisi ko na dein.",
    status: "Aapka parcel hamare paas hai, aapke reply ka intezaar hai.",
  },
};

const hi: Phrases = {
  hello: (name) => (name ? `नमस्ते ${name}, ` : "नमस्ते, "),
  opening: {
    CUSTOMER_NOT_REACHABLE: (brand, item) => `Dellivery से आपके ${brand} ऑर्डर (${item}) के बारे में। हमारा कूरियर आया था, पर आपसे संपर्क नहीं हो पाया। हम दोबारा कब आएँ: कौन सा दिन, और सुबह, दोपहर या शाम?`,
    ADDRESS_ISSUE: (brand, item) => `Dellivery से आपके ${brand} ऑर्डर (${item}) के बारे में। हमारे कूरियर को आपका पता नहीं मिला। कृपया मकान नंबर और गली, पास का लैंडमार्क, और पिनकोड भेजिए।`,
    FUTURE_DELIVERY_REQUESTED: (brand, item) => `Dellivery से आपके ${brand} ऑर्डर (${item}) के बारे में। आपने बाद में डिलीवरी के लिए कहा था। कौन सा दिन ठीक रहेगा, और सुबह, दोपहर या शाम?`,
    CUSTOMER_REFUSED: (brand, item) => `Dellivery से आपके ${brand} ऑर्डर (${item}) के बारे में। यह ऑर्डर लेने से मना किया गया था। क्या आपको यह अब भी चाहिए? हाँ, तो दिन और समय बताइए। नहीं, तो हम इसे वापस भेज देंगे।`,
    COD_NOT_READY: (brand, item) => `Dellivery से आपके ${brand} ऑर्डर (${item}) के बारे में। कूरियर के आने पर नकद तैयार नहीं था। आप ऑनलाइन भुगतान कर सकते हैं, या नकद के लिए दिन और समय बताइए, हम दोबारा आएँगे।`,
  },
  stopHint: "संदेश बंद करने के लिए STOP भेजें।",
  slot: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
  askSlot: "डिलीवरी कब करें? दिन बताइए (आज से 3 दिन तक, रविवार नहीं) और सुबह, दोपहर या शाम।",
  askSlotTime: (day) => `${day} को किस समय: सुबह, दोपहर या शाम?`,
  askSlotDay: (slot) => `किस दिन ${slot} को आएँ? आज से 3 दिन तक, रविवार नहीं।`,
  askAddress: "कृपया मकान नंबर और गली, पास का लैंडमार्क, और पिनकोड भेजिए।",
  askLine1: "कृपया मकान या फ्लैट नंबर और गली भेजिए।",
  askLandmark: "आपके पास की कोई जानी-मानी जगह बताइए, जैसे मंदिर, स्कूल या दुकान।",
  askPincode: "आपका 6 अंकों का पिनकोड क्या है?",
  askCity: "यह पता किस शहर में है?",
  badPincode: (pincode) => `${pincode} सही पिनकोड नहीं है। पिनकोड 6 अंकों का होता है। कृपया जाँचकर दोबारा भेजिए।`,
  unservedPincode: (pincode) => `माफ़ कीजिए, पिनकोड ${pincode} पर हम डिलीवरी नहीं करते। कृपया इसे जाँचिए, या कोई दूसरा पता भेजिए।`,
  badDate: {
    SUNDAY: (day) => `रविवार को डिलीवरी नहीं होती। सबसे नज़दीकी दिन ${day} है।`,
    TOO_FAR: (day) => `हम केवल 3 दिन आगे तक बुक कर सकते हैं। सबसे नज़दीकी दिन ${day} है।`,
    PAST: (day) => `वह समय निकल चुका है। सबसे नज़दीकी दिन ${day} है।`,
  },
  confirm: (lines) => `कृपया जाँच लीजिए:\n${lines.join("\n")}\nक्या यह सही है? हाँ या नहीं लिखिए।`,
  line: {
    delivery: (day, slot) => `• डिलीवरी: ${day}, ${slot}`,
    address: (address) => `• पता: ${address}`,
    prepaid: "• भुगतान: नकद की जगह ऑनलाइन",
  },
  confirmReturn: (item, brand) => `पुष्टि कीजिए: आपको यह ऑर्डर (${brand} का ${item}) नहीं चाहिए, और हम इसे वापस भेज दें? हाँ या नहीं लिखिए।`,
  confirmReturnNotOrdered: (item, brand) => `माफ़ कीजिए। यह ${brand} का ${item} है; कभी-कभी घर में कोई और ऑर्डर कर देता है। क्या हम इसे वापस भेज दें? हाँ या नहीं लिखिए।`,
  whatToChange: "कोई बात नहीं। क्या बदलना है?",
  doneSlot: (day, slot) => `हो गया। डिलीवरी ${day} को ${slot} में होगी। कृपया फ़ोन चालू रखिए।`,
  doneAddress: "हो गया। आपका नया पता सेव हो गया है।",
  donePrepaid: "हो गया। आपका ऑर्डर अब ऑनलाइन भुगतान पर है। आपको भुगतान लिंक मिलेगा।",
  doneReturn: "हो गया। हम यह ऑर्डर वापस भेज देंगे। आपको और कुछ नहीं करना है।",
  delayed: "धन्यवाद, हमने इसे नोट कर लिया है। अभी सिस्टम धीमा है, हम थोड़ी देर में अपडेट कर देंगे और कुछ बदला तो यहीं बताएँगे।",
  noMoneyOff: "माफ़ कीजिए, हम छूट, रिफ़ंड या मुफ़्त डिलीवरी का वादा नहीं कर सकते।",
  options: "हम आपके बताए दिन दोबारा आ सकते हैं, ऑनलाइन भुगतान कर सकते हैं, या ऑर्डर वापस भेज सकते हैं। आप क्या चाहेंगे?",
  optionsNoOnline: "हम आपके बताए दिन दोबारा आ सकते हैं, या ऑर्डर वापस भेज सकते हैं। आप क्या चाहेंगे?",
  noOnline: "इस ऑर्डर के लिए ऑनलाइन भुगतान उपलब्ध नहीं है।",
  offTopic: "मैं केवल आपकी डिलीवरी में मदद कर सकता हूँ।",
  unclear: "माफ़ कीजिए, मैं समझ नहीं पाया।",
  handover: "मैंने अपनी टीम को बता दिया है। वे आपको यहीं जवाब देंगे।",
  handedOver: "आपका अनुरोध हमारी टीम के पास है। वे आपको यहीं जवाब देंगे।",
  politeClose: "आपको हुई परेशानी के लिए माफ़ कीजिए। हम आपको और परेशान नहीं करेंगे। डिलीवरी में मदद चाहिए हो तो यहीं जवाब दीजिए, हमारी टीम मदद करेगी।",
  optedOut: "अब आपको हमारी ओर से कोई संदेश नहीं आएगा।",
  reminder: (brand, item) => `आपके ${brand} ऑर्डर (${item}) के बारे में एक रिमाइंडर। हम आपके जवाब का इंतज़ार कर रहे हैं। इसके बाद हमारी टीम आगे देखेगी।`,
  thanks: "धन्यवाद। कुछ बदलना हो तो यहीं संदेश भेजिए।",
  answers: {
    whichOrder: (item, brand) => `यह आपका ${brand} का ऑर्डर है: ${item}।`,
    amount: (amount) => `आपको ${amount} देने हैं।`,
    alreadyOnline: "यह ऑर्डर ऑनलाइन भुगतान पर है, नकद नहीं देना है।",
    whoAreYou: (brand) => `यह Dellivery है, आपके ${brand} ऑर्डर का कूरियर। हम यहाँ कभी OTP, PIN या कार्ड की जानकारी नहीं माँगते।`,
    howToPay: "ऑनलाइन भुगतान चुनने पर आपको भुगतान लिंक मिलेगा। अपना PIN या OTP किसी को न दें।",
    status: "आपका पार्सल हमारे पास है और आपके जवाब का इंतज़ार है।",
  },
};

const ta: Phrases = {
  hello: (name) => (name ? `வணக்கம் ${name}, ` : "வணக்கம், "),
  opening: {
    CUSTOMER_NOT_REACHABLE: (brand, item) => `உங்கள் ${brand} ஆர்டர் (${item}) குறித்து Dellivery-யிலிருந்து. எங்கள் கூரியர் வந்தபோது உங்களைத் தொடர்பு கொள்ள முடியவில்லை. மீண்டும் எப்போது வரலாம்: எந்த நாள், காலை, மதியம் அல்லது மாலை?`,
    ADDRESS_ISSUE: (brand, item) => `உங்கள் ${brand} ஆர்டர் (${item}) குறித்து Dellivery-யிலிருந்து. எங்கள் கூரியரால் உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை. வீட்டு எண் மற்றும் தெரு, அருகிலுள்ள அடையாளம், பின்கோடு ஆகியவற்றை அனுப்புங்கள்.`,
    FUTURE_DELIVERY_REQUESTED: (brand, item) => `உங்கள் ${brand} ஆர்டர் (${item}) குறித்து Dellivery-யிலிருந்து. பிறகு டெலிவரி செய்யச் சொன்னீர்கள். எந்த நாள் வசதியாக இருக்கும், காலை, மதியம் அல்லது மாலை?`,
    CUSTOMER_REFUSED: (brand, item) => `உங்கள் ${brand} ஆர்டர் (${item}) குறித்து Dellivery-யிலிருந்து. இந்த ஆர்டர் மறுக்கப்பட்டதாகப் பதிவாகியுள்ளது. இது இன்னும் வேண்டுமா? வேண்டுமென்றால் நாளும் நேரமும் சொல்லுங்கள். வேண்டாமென்றால் திருப்பி அனுப்புகிறோம்.`,
    COD_NOT_READY: (brand, item) => `உங்கள் ${brand} ஆர்டர் (${item}) குறித்து Dellivery-யிலிருந்து. கூரியர் வந்தபோது பணம் தயாராக இல்லை. ஆன்லைனில் செலுத்தலாம், அல்லது பணமாகச் செலுத்த நாளும் நேரமும் சொல்லுங்கள், மீண்டும் வருகிறோம்.`,
  },
  stopHint: "செய்திகளை நிறுத்த STOP என்று அனுப்புங்கள்.",
  slot: { morning: "காலை", afternoon: "மதியம்", evening: "மாலை" },
  askSlot: "எப்போது டெலிவரி செய்யலாம்? நாளையும் (இன்று முதல் 3 நாட்களுக்குள், ஞாயிறு தவிர) காலை, மதியம் அல்லது மாலை என்பதையும் சொல்லுங்கள்.",
  askSlotTime: (day) => `${day} அன்று எந்த நேரம்: காலை, மதியம் அல்லது மாலை?`,
  askSlotDay: (slot) => `எந்த நாள் ${slot} வரலாம்? இன்று முதல் 3 நாட்களுக்குள், ஞாயிறு தவிர.`,
  askAddress: "வீட்டு எண் மற்றும் தெரு, அருகிலுள்ள அடையாளம், பின்கோடு ஆகியவற்றை அனுப்புங்கள்.",
  askLine1: "உங்கள் வீட்டு எண் மற்றும் தெருவை அனுப்புங்கள்.",
  askLandmark: "அருகிலுள்ள தெரிந்த இடத்தைச் சொல்லுங்கள், உதாரணமாக கோவில், பள்ளி அல்லது கடை.",
  askPincode: "உங்கள் 6 இலக்க பின்கோடு என்ன?",
  askCity: "இந்த முகவரி எந்த நகரத்தில் உள்ளது?",
  badPincode: (pincode) => `${pincode} சரியான பின்கோடு அல்ல. பின்கோடு 6 இலக்கங்கள் கொண்டது. சரிபார்த்து மீண்டும் அனுப்புங்கள்.`,
  unservedPincode: (pincode) => `மன்னிக்கவும், ${pincode} பின்கோடுக்கு நாங்கள் டெலிவரி செய்வதில்லை. சரிபாருங்கள், அல்லது வேறு முகவரியை அனுப்புங்கள்.`,
  badDate: {
    SUNDAY: (day) => `ஞாயிற்றுக்கிழமை டெலிவரி இல்லை. அருகிலுள்ள நாள் ${day}.`,
    TOO_FAR: (day) => `3 நாட்களுக்குள் மட்டுமே பதிவு செய்ய முடியும். அருகிலுள்ள நாள் ${day}.`,
    PAST: (day) => `அந்த நேரம் கடந்துவிட்டது. அருகிலுள்ள நாள் ${day}.`,
  },
  confirm: (lines) => `சரிபாருங்கள்:\n${lines.join("\n")}\nஇது சரியா? ஆம் அல்லது இல்லை என்று பதில் அனுப்புங்கள்.`,
  line: {
    delivery: (day, slot) => `• டெலிவரி: ${day}, ${slot}`,
    address: (address) => `• முகவரி: ${address}`,
    prepaid: "• கட்டணம்: பணத்திற்குப் பதிலாக ஆன்லைன்",
  },
  confirmReturn: (item, brand) => `உறுதிப்படுத்துங்கள்: இந்த ஆர்டர் (${brand}, ${item}) உங்களுக்கு வேண்டாம், திருப்பி அனுப்பலாமா? ஆம் அல்லது இல்லை என்று பதில் அனுப்புங்கள்.`,
  confirmReturnNotOrdered: (item, brand) => `மன்னிக்கவும். இது ${brand} நிறுவனத்தின் ${item}; சில நேரம் குடும்பத்தில் வேறொருவர் ஆர்டர் செய்திருக்கலாம். இதைத் திருப்பி அனுப்பலாமா? ஆம் அல்லது இல்லை என்று பதில் அனுப்புங்கள்.`,
  whatToChange: "பரவாயில்லை. எதை மாற்ற வேண்டும்?",
  doneSlot: (day, slot) => `முடிந்தது. ${day} அன்று ${slot} டெலிவரி செய்வோம். உங்கள் போனை ஆன் செய்து வையுங்கள்.`,
  doneAddress: "முடிந்தது. உங்கள் புதிய முகவரி சேமிக்கப்பட்டது.",
  donePrepaid: "முடிந்தது. உங்கள் ஆர்டர் ஆன்லைன் கட்டணத்திற்கு மாற்றப்பட்டது. உங்களுக்குக் கட்டண இணைப்பு வரும்.",
  doneReturn: "முடிந்தது. இந்த ஆர்டரைத் திருப்பி அனுப்புகிறோம். நீங்கள் வேறு எதுவும் செய்ய வேண்டாம்.",
  delayed: "நன்றி, குறித்துக்கொண்டோம். எங்கள் சிஸ்டம் இப்போது மெதுவாக உள்ளது. விரைவில் பதிவு செய்து, ஏதாவது மாறினால் இங்கே தெரிவிப்போம்.",
  noMoneyOff: "மன்னிக்கவும், தள்ளுபடி, பணம் திரும்பப் பெறுதல் அல்லது இலவச டெலிவரி குறித்து நாங்கள் வாக்குறுதி அளிக்க முடியாது.",
  options: "நீங்கள் சொல்லும் நாளில் மீண்டும் வரலாம், ஆன்லைன் கட்டணத்திற்கு மாற்றலாம், அல்லது ஆர்டரைத் திருப்பி அனுப்பலாம். எது வேண்டும்?",
  optionsNoOnline: "நீங்கள் சொல்லும் நாளில் மீண்டும் வரலாம், அல்லது ஆர்டரைத் திருப்பி அனுப்பலாம். எது வேண்டும்?",
  noOnline: "இந்த ஆர்டருக்கு ஆன்லைன் கட்டணம் இல்லை.",
  offTopic: "உங்கள் டெலிவரி தொடர்பாக மட்டுமே என்னால் உதவ முடியும்.",
  unclear: "மன்னிக்கவும், எனக்குப் புரியவில்லை.",
  handover: "எங்கள் குழுவிடம் தெரிவித்துள்ளேன். அவர்கள் இங்கேயே பதில் அளிப்பார்கள்.",
  handedOver: "உங்கள் கோரிக்கை எங்கள் குழுவிடம் உள்ளது. அவர்கள் இங்கேயே பதில் அளிப்பார்கள்.",
  politeClose: "ஏற்பட்ட சிரமத்திற்கு மன்னிக்கவும். இனி உங்களைத் தொந்தரவு செய்ய மாட்டோம். டெலிவரிக்கு உதவி தேவைப்பட்டால் இங்கே பதில் அனுப்புங்கள், எங்கள் குழு உதவும்.",
  optedOut: "இனி எங்களிடமிருந்து உங்களுக்கு எந்தச் செய்தியும் வராது.",
  reminder: (brand, item) => `உங்கள் ${brand} ஆர்டர் (${item}) குறித்த நினைவூட்டல். உங்கள் பதிலுக்காகக் காத்திருக்கிறோம். இதற்குப் பிறகு எங்கள் குழு கவனித்துக்கொள்ளும்.`,
  thanks: "நன்றி. ஏதாவது மாற்ற வேண்டுமென்றால் இங்கே செய்தி அனுப்புங்கள்.",
  answers: {
    whichOrder: (item, brand) => `இது உங்கள் ${brand} ஆர்டர்: ${item}.`,
    amount: (amount) => `செலுத்த வேண்டிய தொகை ${amount}.`,
    alreadyOnline: "இந்த ஆர்டர் ஆன்லைன் கட்டணத்தில் உள்ளது, பணமாகச் செலுத்த வேண்டாம்.",
    whoAreYou: (brand) => `இது Dellivery, உங்கள் ${brand} ஆர்டரின் கூரியர். OTP, PIN அல்லது கார்டு விவரங்களை நாங்கள் இங்கே ஒருபோதும் கேட்க மாட்டோம்.`,
    howToPay: "ஆன்லைன் கட்டணத்தைத் தேர்ந்தெடுத்தால் உங்களுக்குக் கட்டண இணைப்பு வரும். PIN அல்லது OTP-ஐ யாரிடமும் பகிர வேண்டாம்.",
    status: "உங்கள் பார்சல் எங்களிடம் உள்ளது, உங்கள் பதிலுக்காகக் காத்திருக்கிறோம்.",
  },
};

export const PHRASES: Record<Language, Phrases> = { en, hi, hinglish, ta };

const LOCALES: Record<Language, string> = { en: "en-IN", hi: "hi-IN", hinglish: "en-IN", ta: "ta-IN" };

/** For example "Saturday, 26 December", in the customer's language. */
export function sayDay(date: string, language: Language): string {
  return new Intl.DateTimeFormat(LOCALES[language], { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
    .format(new Date(`${date}T00:00:00Z`));
}
