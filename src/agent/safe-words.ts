/**
 * Words that can go to the AI even when a message contains an address. Everything else in such
 * a message is hidden, so a street or building we have never heard of stays private.
 */
const words = (list: string) => list.trim().split(/\s+/);

export const SAFE_WORDS = new Set([
  ...words(`
    a able about actually after afternoon again all already also always am an and any anymore anytime are around as ask at
    available back bad be because been before being better between book both boy bring but by call can cancel cannot cant
    cash change changed cod come coming complete confirm confirmed correct correction could courier customer date day
    days deliver delivered delivery did didnt different do does dont done door-step early else enough evening every exact
    family fine first for friday from full get give given go going good got had has have hello help here hey hi him his
    home how i if im in incomplete incorrect instead is isnt it its just keep know landmark last late later leave let like
    link little long look make many may maybe me message messages mine missing mistake monday money more morning my name
    near nearby need never new next night no nope not nothing now number of off office ok okay old on once one online only
    or order ordered other our out outside over package parcel pay payment person phone pin pincode pin-code place please pls
    possible previous proper put reach read ready really received refund regarding reply return right same saturday say
    second send sent shall share she should slot some someone soon sorry still stop street-name sunday sure take tell than
    thank thanks that the their them then there these they thing this thursday time to today tomorrow tonight too town try
    tuesday under until up update updated upi us wait want was we wednesday week weekend well went were what when where
    which while who whom why will with within without wont work working works would write wrong yeah yep yes yesterday
    yet you your zip behind opposite opp beside adjacent above below address addr location discount free accept offer cashback useless idiot idiots stupid worst
    company hell waste wasting service pathetic fraud scam human agent manager care talk speak talking speaking real staff executive
    operator representative connect transfer directly`),
  ...words(`
    aa aaj aaja aajao aana aao aap aapka aapke aapko ab abhi accha acha achha agar aisa aisi apna apne aur aya aye baad baar
    baat bad badal badlo bagal bahar bas batao bata bataya baje band beech bhai bhaiya bhaiyya bhej bhejo bhejna bhejiye bhejdo bhi
    bilkul bol bola bolo cahiye chahie chahiye chaiye chal chalega chalo dal dalo de dedo dena denge dete di dijiye din diya do
    dobara dopahar dopaher dono du dunga dungi ek fir gaya gaye ghar gharwale galat galti ha haa haan haanji haa ho hoga hogi hona
    hoon hota hu hua hum humara hun is isko iska ismein itna ja jaana jab jaldi jao jaye ji jo jyada ka kab kabhi kaha kahan kal
    kar karke karna karo karta karte karun kariye karunga karungi kaise kaisa ke ki kisi kitna ko koi kripya kuch kya kyu kyun
    laga lao le lekin lelo lena lijiye liya lo lunga main mai maine mat matlab me mein mera mere meri mil mila milega milna
    mujhe mujhse na nahi nahin nai naya naam nazdeek ne nhi number nahin paas pas par parso parson pata pe peeche pehle phir phone
    pichhe piche poora pura purana raat rakh rakho rahega rahenge raha rahe rahi rahta rahte rehta rehte rahunga rupaye sab sahab
    sahi saamne samne sakta sakte sakti se shaam sham shaniwar sir somwar subah subeh sunday tab tak teen thik theek tha the thi
    thoda to toh tum tumhara tarikh upar neeche niche uska usko vapas wahan wahi waha waala wala wale wali wapas wo woh ye yeh yaar
    yahan yaha hai hain hi honge nikat theekh sahihai insaan insan aadmi karmchari karwao karwa karvao karao kara karaiye karni
    unhe unhi unko seedhe batana bataunga bataungi`),
  ...words(`
    है हैं हूँ हूं था थी थे हो होगा होगी हुआ का की के को से में मे पर पे ने और या भी ही तो अब आज कल परसों परसो सुबह दोपहर शाम रात को बजे
    दिन बाद पहले यह ये वह वो वे इस उस मेरा मेरी मेरे मुझे मैं मैंने हम हमारा हमें आप आपका आपको कृपया धन्यवाद माफ़ माफ कीजिए कीजिये करें करो कर
    दो दें दीजिए दीजिये दे भेज भेजो भेजें भेजिए भेजना आ आइए आओ आएं जाइए जाओ जाए ले लें लो लूँगा लूंगा चाहिए नहीं नही ना न मत हाँ हां जी सही ठीक
    गलत ग़लत पता नया नयी पुराना पूरा घर मकान-का नंबर नम्बर नं पिन पिनकोड कोड लैंडमार्क पास नजदीक नज़दीक निकट सामने पीछे बगल ऊपर नीचे शहर
    बदल बदलो बदलना बदलें अधूरा था। है। हैं। लिख लिखा लिखें नोट कॉल फोन फ़ोन बंद ऑर्डर पार्सल डिलीवरी डिलिवरी पैसे नकद ऑनलाइन भुगतान लिंक
    क्या कब कहाँ कैसे क्यों कौन सोमवार मंगलवार बुधवार गुरुवार शुक्रवार शनिवार रविवार इतवार अपना अपने नाम एक वापस रद्द
    किसी कोई इंसान इन्सान आदमी व्यक्ति कर्मचारी एजेंट मैनेजर स्टाफ बात करनी करना कराइए कराइये कराओ करवाइए करवाओ करवा करा जोड़िए
    सीधे उन्हें उन्हीं उनको बताना बताऊँगा बताऊंगा बताऊँगी बताऊंगी चाहता चाहती`),
  ...words(`
    ஆம் ஆமாம் இல்லை சரி தவறு தவறானது முகவரி என் எனது என்னுடைய நான் எனக்கு நீங்கள் உங்கள் அருகில் அருகே பக்கத்தில் எதிரில் எதிரே பின்னால் முன்னால்
    பின்கோடு பின் கோடு லேண்ட்மார்க் அடையாளம் வீடு வீட்டு எண் நம்பர் இன்று நாளை மறுநாள் நாளைக்கு காலை காலையில் மதியம் மாலை மாலையில் இரவு
    வாருங்கள் வாங்க அனுப்புங்கள் அனுப்பு அனுப்பவும் கொடுங்கள் வேண்டும் வேண்டாம் மன்னிக்கவும் நன்றி இது அது தான் புதிய பழைய சரியான மாற்றவும்
    மாற்றுங்கள் மாற்று பெயர் நகரம் ஒரு மற்றும் போன் பார்சல் டெலிவரி ஆர்டர் பணம் ஆன்லைனில் ஞாயிறு திங்கள் செவ்வாய் புதன் வியாழன் வெள்ளி சனி
    கிழமை முழு இதோ உள்ளது இருக்கு இருக்கிறது ஆகும் முகவரியை யாராவது யாரிடமாவது ஒருவர் ஒருவரை ஒருவரிடம் ஊழியர் ஊழியரை ஊழியரிடம்
    மனிதர் மனிதரிடம் நபர் நபரிடம் ஆள் ஆளிடம் ஏஜென்ட் ஏஜெண்ட் மேனேஜர் மேலாளர் மேலாளரிடம் பேச பேசணும் பேசலாமா பேசவேண்டும் சொல்ல
    நேரடியாக நேரடியாகச் விரும்புகிறேன் இணைக்கவும் இணையுங்கள் இணைத்து`),
]);

/** Ordinary words for a home, which start an address only when a number follows: "ghar no 14". */
export const HOME_WORDS = new Set(words("home ghar makan मकान घर வீடு வீட்டு"));
export const NUMBER_WORDS = new Set(words("no number num नंबर नम्बर नं எண் நம்பர்"));

/** Words that belong to an address when they sit beside a number or an unknown word. */
export const ADDRESS_WORDS = new Set(
  words(`
    city house flat plot door shop room floor block tower wing building bldg apartment apartments apt society colony nagar vihar
    enclave extension sector phase lane street road rd st cross layout avenue marg gali galli mohalla chowk bazar bazaar market
    village gaon post tehsil district dist taluk kothi bungalow villa residency heights park garden gardens estate complex
    quarters qtr hostel pg hno h.no layouts salai theru nivas niwas bhavan bhawan sadan
    temple mandir masjid mosque church gurudwara school college hospital clinic atm bank station metro petrol pump mall gate
    फ्लैट फ़्लैट प्लॉट गली सेक्टर रोड सड़क नगर कॉलोनी कालोनी मोहल्ला मंदिर स्कूल अस्पताल बैंक चौक बाजार बाज़ार गाँव गांव
    தெரு சாலை நகர் காலனி பிளாட் பிளாக் கோவில் கோயில் பள்ளி மருத்துவமனை வங்கி சந்து`),
);
