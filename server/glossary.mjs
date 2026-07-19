// Curated EN<->FR medical terminology, following Le MeSH bilingue (Inserm/NLM) preferred
// terms. `en` lists English synonyms (first = preferred rendering for FR->EN anchors),
// `fr` is the preferred French rendering, `frAlt` adds French synonyms that should also
// match when the patient speaks. `skipFr: true` disables FR-side matching for entries
// whose French term is a common polysemous word (e.g. "goutte" = drop).
export const GLOSSARY = [
  // Cardiovascular
  { en: ['heart attack', 'myocardial infarction'], fr: 'infarctus du myocarde', frAlt: ['crise cardiaque'] },
  { en: ['stroke', 'cerebrovascular accident'], fr: 'accident vasculaire cérébral', frAlt: ['AVC'] },
  { en: ['high blood pressure', 'hypertension'], fr: 'hypertension artérielle' },
  { en: ['low blood pressure', 'hypotension'], fr: 'hypotension artérielle' },
  { en: ['heart failure'], fr: 'insuffisance cardiaque' },
  { en: ['atrial fibrillation'], fr: 'fibrillation auriculaire' },
  { en: ['arrhythmia', 'irregular heartbeat'], fr: 'arythmie cardiaque', frAlt: ['trouble du rythme cardiaque'] },
  { en: ['angina'], fr: 'angine de poitrine' },
  { en: ['palpitations'], fr: 'palpitations' },
  { en: ['blood clot'], fr: 'caillot sanguin', frAlt: ['caillot de sang'] },
  { en: ['deep vein thrombosis'], fr: 'thrombose veineuse profonde', frAlt: ['phlébite'] },
  { en: ['pulmonary embolism'], fr: 'embolie pulmonaire' },
  { en: ['pacemaker'], fr: 'stimulateur cardiaque' },
  { en: ['coronary bypass', 'bypass surgery'], fr: 'pontage coronarien' },
  { en: ['blood pressure'], fr: 'tension artérielle' },
  { en: ['heart rate'], fr: 'fréquence cardiaque' },
  { en: ['pulse'], fr: 'pouls' },
  { en: ['cholesterol'], fr: 'cholestérol' },
  { en: ['heart murmur'], fr: 'souffle cardiaque' },
  { en: ['chest pain'], fr: 'douleur thoracique', frAlt: ['douleurs thoraciques', 'douleur à la poitrine', 'douleurs à la poitrine'] },

  // Respiratory
  { en: ['asthma'], fr: 'asthme' },
  { en: ['pneumonia'], fr: 'pneumonie' },
  { en: ['bronchitis'], fr: 'bronchite' },
  { en: ['tuberculosis'], fr: 'tuberculose' },
  { en: ['chronic obstructive pulmonary disease', 'COPD'], fr: 'bronchopneumopathie chronique obstructive', frAlt: ['BPCO'] },
  { en: ['shortness of breath', 'breathlessness'], fr: 'essoufflement', frAlt: ['dyspnée', 'essoufflé', 'essoufflée'] },
  { en: ['wheezing'], fr: 'respiration sifflante', frAlt: ['sibilances'] },
  { en: ['cough'], fr: 'toux' },
  { en: ['sore throat'], fr: 'mal de gorge' },
  { en: ['flu', 'influenza'], fr: 'grippe' },
  { en: ['common cold', 'head cold'], fr: 'rhume' },
  { en: ['sinusitis', 'sinus infection'], fr: 'sinusite' },
  { en: ['COVID-19', 'covid'], fr: 'COVID-19' },
  { en: ['whooping cough'], fr: 'coqueluche' },

  // Digestive
  { en: ['nausea'], fr: 'nausée', frAlt: ['nausées'] },
  { en: ['vomiting', 'throwing up'], fr: 'vomissements' },
  { en: ['diarrhea', 'diarrhoea'], fr: 'diarrhée' },
  { en: ['constipation'], fr: 'constipation' },
  { en: ['acid reflux', 'heartburn'], fr: 'reflux gastro-œsophagien', frAlt: ['brûlures d’estomac', 'remontées acides'] },
  { en: ['abdominal pain', 'stomach ache', 'belly pain'], fr: 'douleur abdominale', frAlt: ['douleurs abdominales', 'mal au ventre', 'mal de ventre'] },
  { en: ['ulcer'], fr: 'ulcère' },
  { en: ['appendicitis'], fr: 'appendicite' },
  { en: ['gallstones'], fr: 'calculs biliaires' },
  { en: ['gallbladder'], fr: 'vésicule biliaire' },
  { en: ['liver'], fr: 'foie' },
  { en: ['hepatitis'], fr: 'hépatite' },
  { en: ['irritable bowel syndrome'], fr: 'syndrome de l’intestin irritable', frAlt: ['colopathie fonctionnelle'] },
  { en: ["Crohn's disease"], fr: 'maladie de Crohn' },
  { en: ['hernia'], fr: 'hernie' },
  { en: ['hemorrhoids', 'haemorrhoids'], fr: 'hémorroïdes' },
  { en: ['jaundice'], fr: 'jaunisse', frAlt: ['ictère'] },

  // Kidney / urinary
  { en: ['kidney failure'], fr: 'insuffisance rénale' },
  { en: ['kidney stones', 'kidney stone'], fr: 'calculs rénaux', frAlt: ['calcul rénal'] },
  { en: ['kidney'], fr: 'rein', frAlt: ['reins'] },
  { en: ['urinary tract infection', 'UTI', 'bladder infection'], fr: 'infection urinaire', frAlt: ['cystite'] },
  { en: ['bladder'], fr: 'vessie' },
  { en: ['prostate'], fr: 'prostate' },
  { en: ['dialysis'], fr: 'dialyse' },
  { en: ['blood in the urine'], fr: 'sang dans les urines', frAlt: ['hématurie'] },
  { en: ['incontinence'], fr: 'incontinence' },

  // Neurology
  { en: ['seizure', 'convulsion'], fr: 'crise d’épilepsie', frAlt: ['crise convulsive', 'convulsions'] },
  { en: ['epilepsy'], fr: 'épilepsie' },
  { en: ['migraine'], fr: 'migraine' },
  { en: ['headache', 'headaches'], fr: 'mal de tête', frAlt: ['maux de tête', 'céphalée', 'céphalées'] },
  { en: ['concussion'], fr: 'commotion cérébrale' },
  { en: ['dizziness'], fr: 'étourdissements', frAlt: ['vertige', 'vertiges'] },
  { en: ['fainting', 'passing out'], fr: 'évanouissement', frAlt: ['syncope', 'perte de connaissance'] },
  { en: ['numbness'], fr: 'engourdissement', frAlt: ['engourdissements'] },
  { en: ['tingling', 'pins and needles'], fr: 'fourmillements', frAlt: ['picotements', 'paresthésies'] },
  { en: ['multiple sclerosis'], fr: 'sclérose en plaques' },
  { en: ["Parkinson's disease"], fr: 'maladie de Parkinson' },
  { en: ["Alzheimer's disease"], fr: 'maladie d’Alzheimer' },
  { en: ['dementia'], fr: 'démence' },
  { en: ['sciatica'], fr: 'sciatique' },
  { en: ['herniated disc', 'slipped disc'], fr: 'hernie discale' },
  { en: ['tremor', 'tremors'], fr: 'tremblements' },
  { en: ['memory loss'], fr: 'perte de mémoire', frAlt: ['troubles de la mémoire'] },

  // Endocrine
  { en: ['type 2 diabetes'], fr: 'diabète de type 2' },
  { en: ['type 1 diabetes'], fr: 'diabète de type 1' },
  { en: ['diabetes'], fr: 'diabète' },
  { en: ['blood sugar'], fr: 'glycémie', frAlt: ['taux de sucre dans le sang', 'sucre dans le sang'] },
  { en: ['insulin'], fr: 'insuline' },
  { en: ['thyroid'], fr: 'thyroïde' },
  { en: ['hypothyroidism', 'underactive thyroid'], fr: 'hypothyroïdie' },
  { en: ['hyperthyroidism', 'overactive thyroid'], fr: 'hyperthyroïdie' },
  { en: ['gout'], fr: 'goutte', skipFr: true },

  // Musculoskeletal
  { en: ['fracture', 'broken bone'], fr: 'fracture' },
  { en: ['sprain'], fr: 'entorse' },
  { en: ['rheumatoid arthritis'], fr: 'polyarthrite rhumatoïde' },
  { en: ['osteoarthritis'], fr: 'arthrose' },
  { en: ['arthritis'], fr: 'arthrite' },
  { en: ['osteoporosis'], fr: 'ostéoporose' },
  { en: ['back pain'], fr: 'mal de dos', frAlt: ['lombalgie', 'douleurs lombaires'] },
  { en: ['joint pain'], fr: 'douleurs articulaires', frAlt: ['douleur articulaire'] },
  { en: ['swelling'], fr: 'gonflement', frAlt: ['œdème', 'enflure'] },
  { en: ['plaster cast'], fr: 'plâtre' },
  { en: ['crutches'], fr: 'béquilles' },
  { en: ['physical therapy', 'physiotherapy'], fr: 'kinésithérapie', frAlt: ['rééducation'] },

  // Skin
  { en: ['rash'], fr: 'éruption cutanée', frAlt: ['rougeurs'] },
  { en: ['itching', 'itchy'], fr: 'démangeaisons', frAlt: ['prurit'] },
  { en: ['eczema'], fr: 'eczéma' },
  { en: ['psoriasis'], fr: 'psoriasis' },
  { en: ['hives'], fr: 'urticaire' },
  { en: ['burn'], fr: 'brûlure' },
  { en: ['wound'], fr: 'plaie' },
  { en: ['blister'], fr: 'ampoule', skipFr: true },
  { en: ['mole'], fr: 'grain de beauté' },
  { en: ['acne'], fr: 'acné' },

  // Infection / immune
  { en: ['infection'], fr: 'infection' },
  { en: ['inflammation'], fr: 'inflammation' },
  { en: ['fever'], fr: 'fièvre' },
  { en: ['chills'], fr: 'frissons' },
  { en: ['allergic reaction'], fr: 'réaction allergique' },
  { en: ['allergy', 'allergies'], fr: 'allergie', frAlt: ['allergies'] },
  { en: ['anaphylaxis'], fr: 'anaphylaxie', frAlt: ['choc anaphylactique'] },
  { en: ['penicillin'], fr: 'pénicilline' },
  { en: ['antibiotic', 'antibiotics'], fr: 'antibiotique', frAlt: ['antibiotiques'] },
  { en: ['vaccine', 'vaccines'], fr: 'vaccin', frAlt: ['vaccins'] },
  { en: ['vaccination', 'immunization'], fr: 'vaccination' },
  { en: ['HIV'], fr: 'VIH' },
  { en: ['AIDS'], fr: 'sida' },
  { en: ['sepsis', 'blood poisoning'], fr: 'septicémie', frAlt: ['sepsis'] },
  { en: ['measles'], fr: 'rougeole' },
  { en: ['chickenpox'], fr: 'varicelle' },
  { en: ['shingles'], fr: 'zona' },
  { en: ['meningitis'], fr: 'méningite' },

  // Oncology
  { en: ['breast cancer'], fr: 'cancer du sein' },
  { en: ['lung cancer'], fr: 'cancer du poumon' },
  { en: ['colorectal cancer', 'colon cancer'], fr: 'cancer colorectal', frAlt: ['cancer du côlon'] },
  { en: ['prostate cancer'], fr: 'cancer de la prostate' },
  { en: ['cancer'], fr: 'cancer' },
  { en: ['tumor', 'tumour'], fr: 'tumeur' },
  { en: ['chemotherapy'], fr: 'chimiothérapie', frAlt: ['chimio'] },
  { en: ['radiation therapy', 'radiotherapy'], fr: 'radiothérapie' },
  { en: ['biopsy'], fr: 'biopsie' },
  { en: ['lump'], fr: 'grosseur', frAlt: ['masse suspecte'] },
  { en: ['screening'], fr: 'dépistage' },
  { en: ['metastasis', 'metastases'], fr: 'métastase', frAlt: ['métastases'] },
  { en: ['benign'], fr: 'bénin', frAlt: ['bénigne'] },
  { en: ['malignant'], fr: 'malin', skipFr: true },

  // Tests & procedures
  { en: ['X-ray'], fr: 'radiographie' },
  { en: ['ultrasound'], fr: 'échographie' },
  { en: ['MRI'], fr: 'IRM' },
  { en: ['CT scan', 'CAT scan'], fr: 'scanner' },
  { en: ['blood test'], fr: 'analyse de sang', frAlt: ['prise de sang', 'bilan sanguin'] },
  { en: ['urine test'], fr: 'analyse d’urine', frAlt: ['ECBU'] },
  { en: ['electrocardiogram', 'ECG', 'EKG'], fr: 'électrocardiogramme', frAlt: ['ECG'] },
  { en: ['colonoscopy'], fr: 'coloscopie', frAlt: ['colonoscopie'] },
  { en: ['endoscopy'], fr: 'endoscopie', frAlt: ['fibroscopie'] },
  { en: ['surgery', 'operation'], fr: 'intervention chirurgicale', frAlt: ['opération', 'chirurgie'] },
  { en: ['general anesthesia', 'general anaesthesia'], fr: 'anesthésie générale' },
  { en: ['local anesthesia', 'local anaesthesia'], fr: 'anesthésie locale' },
  { en: ['anesthesia', 'anaesthesia'], fr: 'anesthésie' },
  { en: ['stitches'], fr: 'points de suture', frAlt: ['sutures'] },
  { en: ['blood transfusion', 'transfusion'], fr: 'transfusion sanguine', frAlt: ['transfusion'] },
  { en: ['transplant'], fr: 'greffe', frAlt: ['transplantation'] },
  { en: ['injection'], fr: 'injection' },
  { en: ['intravenous', 'IV drip'], fr: 'perfusion' },
  { en: ['swab'], fr: 'écouvillon' },
  { en: ['vital signs'], fr: 'signes vitaux' },

  // Medication
  { en: ['prescription'], fr: 'ordonnance' },
  { en: ['dosage'], fr: 'posologie' },
  { en: ['dose'], fr: 'dose' },
  { en: ['side effects', 'side effect'], fr: 'effets indésirables', frAlt: ['effet indésirable', 'effets secondaires', 'effet secondaire'] },
  { en: ['painkiller', 'painkillers', 'pain reliever'], fr: 'antidouleur', frAlt: ['antidouleurs', 'antalgique', 'antalgiques'] },
  { en: ['ibuprofen'], fr: 'ibuprofène' },
  { en: ['acetaminophen', 'paracetamol', 'Tylenol'], fr: 'paracétamol', frAlt: ['Doliprane'] },
  { en: ['aspirin'], fr: 'aspirine' },
  { en: ['blood thinner', 'blood thinners', 'anticoagulant'], fr: 'anticoagulant', frAlt: ['anticoagulants', 'fluidifiant sanguin'] },
  { en: ['antidepressant', 'antidepressants'], fr: 'antidépresseur', frAlt: ['antidépresseurs'] },
  { en: ['sleeping pill', 'sleeping pills'], fr: 'somnifère', frAlt: ['somnifères'] },
  { en: ['corticosteroid', 'steroid'], fr: 'corticoïde', frAlt: ['cortisone', 'corticoïdes'] },
  { en: ['inhaler'], fr: 'inhalateur' },
  { en: ['salbutamol', 'albuterol', 'Ventolin'], fr: 'salbutamol', frAlt: ['Ventoline'] },
  { en: ['tablet', 'tablets'], fr: 'comprimé', frAlt: ['comprimés', 'cachet', 'cachets'] },
  { en: ['on an empty stomach', 'fasting'], fr: 'à jeun' },
  { en: ['once a day', 'once daily'], fr: 'une fois par jour' },
  { en: ['twice a day', 'twice daily'], fr: 'deux fois par jour' },
  { en: ['three times a day'], fr: 'trois fois par jour' },

  // Women's health
  { en: ['pregnancy'], fr: 'grossesse' },
  { en: ['pregnant'], fr: 'enceinte' },
  { en: ['breastfeeding'], fr: 'allaitement' },
  { en: ['miscarriage'], fr: 'fausse couche' },
  { en: ['contraception', 'birth control'], fr: 'contraception' },
  { en: ['birth control pill', 'contraceptive pill'], fr: 'pilule contraceptive' },
  { en: ['menstruation'], fr: 'règles', frAlt: ['menstruations'] },
  { en: ['menopause'], fr: 'ménopause' },
  { en: ['childbirth'], fr: 'accouchement' },

  // Mental health
  { en: ['depression'], fr: 'dépression' },
  { en: ['anxiety'], fr: 'anxiété', frAlt: ['angoisse'] },
  { en: ['panic attack'], fr: 'crise de panique', frAlt: ['attaque de panique', 'crise d’angoisse'] },
  { en: ['insomnia'], fr: 'insomnie', frAlt: ['insomnies'] },
  { en: ['suicidal thoughts'], fr: 'idées suicidaires', frAlt: ['pensées suicidaires'] },

  // ENT / eyes / dental
  { en: ['ear infection'], fr: 'otite' },
  { en: ['tonsillitis'], fr: 'angine', frAlt: ['amygdalite'] },
  { en: ['earache'], fr: 'mal d’oreille', frAlt: ['douleur à l’oreille'] },
  { en: ['hearing loss'], fr: 'perte d’audition', frAlt: ['baisse de l’audition'] },
  { en: ['tinnitus', 'ringing in the ears'], fr: 'acouphènes', frAlt: ['bourdonnements d’oreilles'] },
  { en: ['conjunctivitis', 'pink eye'], fr: 'conjonctivite' },
  { en: ['cataract', 'cataracts'], fr: 'cataracte' },
  { en: ['glaucoma'], fr: 'glaucome' },
  { en: ['blurred vision', 'blurry vision'], fr: 'vision floue', frAlt: ['vue trouble'] },
  { en: ['nosebleed'], fr: 'saignement de nez', frAlt: ['épistaxis'] },
  { en: ['toothache'], fr: 'mal de dents', frAlt: ['rage de dents'] },

  // General clinical
  { en: ['symptoms', 'symptom'], fr: 'symptômes', frAlt: ['symptôme'] },
  { en: ['diagnosis'], fr: 'diagnostic' },
  { en: ['treatment'], fr: 'traitement' },
  { en: ['emergency room', 'emergency department', 'ER'], fr: 'urgences' },
  { en: ['pharmacy', 'chemist'], fr: 'pharmacie' },
  { en: ['follow-up'], fr: 'suivi', skipFr: true },
  { en: ['specialist'], fr: 'spécialiste' },
  { en: ['general practitioner', 'family doctor', 'GP'], fr: 'médecin généraliste', frAlt: ['médecin traitant'] },
  { en: ['medical history'], fr: 'antécédents médicaux', frAlt: ['antécédents'] },
  { en: ['chronic'], fr: 'chronique' },
  { en: ['fatigue', 'tiredness', 'exhaustion'], fr: 'fatigue', frAlt: ['épuisement'] },
  { en: ['weight loss'], fr: 'perte de poids', frAlt: ['amaigrissement'] },
  { en: ['weight gain'], fr: 'prise de poids' },
  { en: ['dehydration'], fr: 'déshydratation' },
  { en: ['smoking'], fr: 'tabagisme' },
  { en: ['overdose'], fr: 'surdosage', frAlt: ['surdose'] },
  { en: ['poisoning'], fr: 'intoxication', frAlt: ['empoisonnement'] },
  { en: ['unconscious'], fr: 'inconscient', frAlt: ['sans connaissance'] },
  { en: ['bleeding'], fr: 'saignement', frAlt: ['saignements', 'hémorragie'] },
  { en: ['anemia', 'anaemia'], fr: 'anémie' },
  { en: ['swollen lymph nodes', 'swollen glands'], fr: 'ganglions enflés', frAlt: ['adénopathie'] },
]

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Match with Unicode-aware boundaries (\b breaks on accented letters), longest term
// first so "type 2 diabetes" wins over "diabetes", one anchor per glossary entry, and
// no overlapping matches.
export function findAnchors(text, sourceLang, targetLang) {
  const pair = new Set([sourceLang, targetLang])
  if (!(pair.has('en') && pair.has('fr'))) return []
  const candidates = []
  for (const entry of GLOSSARY) {
    const terms =
      sourceLang === 'en'
        ? entry.en
        : entry.skipFr
          ? []
          : [entry.fr, ...(entry.frAlt ?? [])]
    for (const term of terms) candidates.push({ term, entry })
  }
  candidates.sort((a, b) => b.term.length - a.term.length)

  const claimed = []
  const seenEntries = new Set()
  const anchors = []
  for (const { term, entry } of candidates) {
    if (seenEntries.has(entry)) continue
    // Straight and curly apostrophes are interchangeable in typed French
    const pattern = escapeRe(term).replace(/['’]/g, "['’]")
    // Short all-caps abbreviations (ER, GP, UTI…) must not match ordinary lowercase
    // words ("er, I mean…"), so they are matched case-sensitively.
    const isAbbrev = term.length <= 5 && term === term.toUpperCase() && /[A-Z]/.test(term)
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, isAbbrev ? 'gu' : 'giu')
    // Walk every occurrence: the first may overlap a longer claimed match while a
    // later standalone one is still anchorable.
    for (const m of text.matchAll(re)) {
      const start = m.index
      const end = start + m[0].length
      if (claimed.some(([s, e]) => start < e && end > s)) continue
      claimed.push([start, end])
      seenEntries.add(entry)
      anchors.push({
        source: m[0],
        target: sourceLang === 'en' ? entry.fr : entry.en[0],
        // Canonical MeSH preferred term in the source language: `m[0]` may be a
        // colloquial synonym, so `label` normalises it to the standardized reference.
        label: sourceLang === 'en' ? entry.en[0] : entry.fr,
      })
      break
    }
  }
  return anchors
}
