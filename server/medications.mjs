// Medication pinning — a curated, bundled catalogue of common medications. NO network
// calls: this is a fast, local whole-word matcher used to surface drug mentions and flag
// the risky cases (region-specific brand names, and generics that appear on one side of a
// translation but not the other). It is SURFACING METADATA ONLY — it never feeds routing
// or any gating decision.
//
// `detectMedications(text)` returns [{ term, generic, isBrand }] where:
//   - term    = the exact matched substring (original casing preserved)
//   - generic = the canonical INN generic name for that drug
//   - isBrand = true when `term` matched a brand name rather than a generic
//
// INN generics are near-identical across most Latin-script languages (ibuprofen /
// ibuprofène / ibuprofeno), so a handful of cross-spelling aliases are enough to make the
// source-vs-translation comparison meaningful without a per-language lexicon.

// --- canonical INN generics (aim: ~200-300 most-prescribed) ----------------------------
// Grouped for maintainability; flattened at load. Canonical = INN spelling where it is the
// international standard; national spelling variants live in ALIASES below.
const GENERICS = [
  // Analgesics / antipyretics / NSAIDs
  'paracetamol', 'ibuprofen', 'aspirin', 'naproxen', 'diclofenac', 'ketorolac',
  'celecoxib', 'meloxicam', 'indomethacin', 'ketoprofen', 'piroxicam', 'etoricoxib',
  'mefenamic acid', 'nimesulide',
  // Opioids
  'morphine', 'codeine', 'oxycodone', 'hydrocodone', 'hydromorphone', 'fentanyl',
  'tramadol', 'tapentadol', 'buprenorphine', 'methadone', 'oxymorphone', 'pethidine',
  'meperidine', 'naloxone', 'naltrexone',
  // Antibiotics
  'amoxicillin', 'ampicillin', 'penicillin', 'flucloxacillin', 'cloxacillin',
  'piperacillin', 'cefalexin', 'cephalexin', 'cefuroxime', 'cefixime', 'ceftriaxone',
  'cefazolin', 'cefaclor', 'cefdinir', 'azithromycin', 'clarithromycin', 'erythromycin',
  'ciprofloxacin', 'levofloxacin', 'moxifloxacin', 'ofloxacin', 'norfloxacin',
  'doxycycline', 'minocycline', 'tetracycline', 'clindamycin', 'metronidazole',
  'trimethoprim', 'sulfamethoxazole', 'co-trimoxazole', 'nitrofurantoin', 'gentamicin',
  'tobramycin', 'amikacin', 'vancomycin', 'linezolid', 'rifampicin', 'isoniazid',
  'ethambutol', 'pyrazinamide', 'fosfomycin', 'amoxicillin-clavulanate',
  'co-amoxiclav', 'meropenem', 'imipenem', 'ceftazidime', 'cefpodoxime',
  // Antifungals / antivirals / antiparasitics
  'fluconazole', 'itraconazole', 'ketoconazole', 'nystatin', 'terbinafine',
  'aciclovir', 'acyclovir', 'valaciclovir', 'valacyclovir', 'oseltamivir',
  'ganciclovir', 'ivermectin', 'albendazole', 'mebendazole', 'metformin',
  // Cardiovascular — antihypertensives / heart
  'amlodipine', 'nifedipine', 'diltiazem', 'verapamil', 'felodipine',
  'lisinopril', 'ramipril', 'enalapril', 'perindopril', 'captopril', 'benazepril',
  'losartan', 'valsartan', 'candesartan', 'irbesartan', 'telmisartan', 'olmesartan',
  'atenolol', 'metoprolol', 'bisoprolol', 'carvedilol', 'propranolol', 'nebivolol',
  'labetalol', 'sotalol', 'nadolol',
  'hydrochlorothiazide', 'chlorthalidone', 'indapamide', 'furosemide', 'bumetanide',
  'spironolactone', 'eplerenone', 'amiloride', 'torasemide',
  'digoxin', 'amiodarone', 'flecainide', 'ivabradine', 'nitroglycerin',
  'nitroglycerine', 'glyceryl trinitrate', 'isosorbide', 'hydralazine', 'clonidine',
  'doxazosin', 'prazosin', 'methyldopa',
  // Lipids
  'atorvastatin', 'simvastatin', 'rosuvastatin', 'pravastatin', 'lovastatin',
  'fluvastatin', 'pitavastatin', 'ezetimibe', 'fenofibrate', 'gemfibrozil',
  'evolocumab', 'alirocumab',
  // Anticoagulants / antiplatelets
  'warfarin', 'heparin', 'enoxaparin', 'dalteparin', 'tinzaparin', 'fondaparinux',
  'apixaban', 'rivaroxaban', 'dabigatran', 'edoxaban', 'clopidogrel', 'ticagrelor',
  'prasugrel', 'dipyridamole',
  // Diabetes
  'insulin', 'glimepiride', 'glipizide', 'gliclazide', 'glibenclamide', 'glyburide',
  'sitagliptin', 'saxagliptin', 'linagliptin', 'vildagliptin', 'pioglitazone',
  'empagliflozin', 'dapagliflozin', 'canagliflozin', 'semaglutide', 'liraglutide',
  'dulaglutide', 'exenatide', 'tirzepatide', 'acarbose', 'repaglinide',
  // Respiratory
  'salbutamol', 'salmeterol', 'formoterol', 'terbutaline', 'ipratropium',
  'tiotropium', 'budesonide', 'fluticasone', 'beclomethasone', 'mometasone',
  'montelukast', 'theophylline', 'roflumilast', 'umeclidinium', 'vilanterol',
  // GI
  'omeprazole', 'esomeprazole', 'lansoprazole', 'pantoprazole', 'rabeprazole',
  'ranitidine', 'famotidine', 'cimetidine', 'domperidone', 'metoclopramide',
  'ondansetron', 'loperamide', 'lactulose', 'mesalazine', 'mesalamine',
  'sucralfate', 'bisacodyl', 'senna', 'hyoscine', 'dicyclomine',
  // Psychiatry / neurology
  'sertraline', 'fluoxetine', 'paroxetine', 'citalopram', 'escitalopram',
  'venlafaxine', 'desvenlafaxine', 'duloxetine', 'mirtazapine', 'bupropion',
  'amitriptyline', 'nortriptyline', 'clomipramine', 'imipramine', 'trazodone',
  'diazepam', 'lorazepam', 'alprazolam', 'clonazepam', 'temazepam', 'oxazepam',
  'midazolam', 'zolpidem', 'zopiclone', 'buspirone',
  'olanzapine', 'quetiapine', 'risperidone', 'aripiprazole', 'haloperidol',
  'clozapine', 'paliperidone', 'ziprasidone', 'lurasidone', 'chlorpromazine',
  'lithium', 'valproate', 'valproic acid', 'lamotrigine', 'carbamazepine',
  'oxcarbazepine', 'levetiracetam', 'phenytoin', 'gabapentin', 'pregabalin',
  'topiramate', 'phenobarbital', 'lacosamide',
  'levodopa', 'carbidopa', 'pramipexole', 'ropinirole', 'rasagiline', 'selegiline',
  'donepezil', 'rivastigmine', 'memantine', 'galantamine',
  'sumatriptan', 'rizatriptan', 'methylphenidate', 'atomoxetine', 'lisdexamfetamine',
  // Corticosteroids / endocrine / hormones
  'prednisone', 'prednisolone', 'methylprednisolone', 'dexamethasone',
  'hydrocortisone', 'triamcinolone', 'betamethasone', 'fludrocortisone',
  'levothyroxine', 'liothyronine', 'carbimazole', 'methimazole', 'propylthiouracil',
  'estradiol', 'ethinylestradiol', 'progesterone', 'medroxyprogesterone',
  'norethisterone', 'levonorgestrel', 'testosterone', 'tamsulosin', 'finasteride',
  'dutasteride', 'sildenafil', 'tadalafil', 'vardenafil',
  // Allergy / antihistamines
  'cetirizine', 'loratadine', 'fexofenadine', 'desloratadine', 'levocetirizine',
  'diphenhydramine', 'chlorphenamine', 'chlorpheniramine', 'promethazine',
  'hydroxyzine',
  // Biologics / DMARDs / immunosuppressants
  'methotrexate', 'hydroxychloroquine', 'sulfasalazine', 'leflunomide',
  'azathioprine', 'mycophenolate', 'ciclosporin', 'cyclosporine', 'tacrolimus',
  'sirolimus', 'adalimumab', 'etanercept', 'infliximab', 'rituximab',
  'tocilizumab', 'ustekinumab', 'secukinumab', 'certolizumab', 'golimumab',
  'abatacept', 'tofacitinib', 'baricitinib', 'upadacitinib', 'apremilast',
  'denosumab', 'belimumab',
  // Bone / gout / misc
  'alendronate', 'risedronate', 'zoledronic acid', 'allopurinol', 'febuxostat',
  'colchicine', 'calcitriol', 'cholecalciferol', 'ferrous sulfate', 'folic acid',
  'cyanocobalamin', 'potassium chloride', 'magnesium',
  // Other common
  'epinephrine', 'adrenaline', 'levocarnitine', 'orlistat', 'varenicline',
  'phenazopyridine', 'oxybutynin', 'solifenacin', 'mirabegron', 'sildenafil',
]

// --- cross-spelling / cross-language aliases -> canonical INN ---------------------------
// Keeps the source-vs-translation comparison from false-flagging when the same drug is
// spelled differently on each side. Not exhaustive by design (soft signal).
const ALIASES = {
  // US <-> INN spelling divergences
  acetaminophen: 'paracetamol',
  albuterol: 'salbutamol',
  cephalexin: 'cefalexin',
  acyclovir: 'aciclovir',
  valacyclovir: 'valaciclovir',
  adrenaline: 'epinephrine',
  glyburide: 'glibenclamide',
  rifampin: 'rifampicin',
  mesalamine: 'mesalazine',
  cyclosporine: 'ciclosporin',
  meperidine: 'pethidine',
  'valproic acid': 'valproate',
  nitroglycerine: 'nitroglycerin',
  'co-amoxiclav': 'amoxicillin-clavulanate',
  chlorpheniramine: 'chlorphenamine',
  // Common French forms for high-frequency drugs
  'paracétamol': 'paracetamol',
  'ibuprofène': 'ibuprofen',
  aspirine: 'aspirin',
  insuline: 'insulin',
  morphine: 'morphine',
  codéine: 'codeine',
  'métronidazole': 'metronidazole',
  amoxicilline: 'amoxicillin',
  'pénicilline': 'penicillin',
  'adrénaline': 'epinephrine',
  cortisone: 'hydrocortisone',
  'prednisolone': 'prednisolone',
  // Common Spanish/Portuguese forms
  ibuprofeno: 'ibuprofen',
  aspirina: 'aspirin',
  insulina: 'insulin',
  amoxicilina: 'amoxicillin',
  metformina: 'metformin',
  paracetamolo: 'paracetamol',
}

// --- brand -> canonical generic --------------------------------------------------------
// Widespread brands whose region-specificity is the risky case in a bilingual consult.
const BRANDS = {
  tylenol: 'paracetamol',
  panadol: 'paracetamol',
  doliprane: 'paracetamol',
  efferalgan: 'paracetamol',
  advil: 'ibuprofen',
  motrin: 'ibuprofen',
  nurofen: 'ibuprofen',
  brufen: 'ibuprofen',
  aleve: 'naproxen',
  naprosyn: 'naproxen',
  voltaren: 'diclofenac',
  voltarene: 'diclofenac',
  celebrex: 'celecoxib',
  ventolin: 'salbutamol',
  ventoline: 'salbutamol',
  proventil: 'salbutamol',
  proair: 'salbutamol',
  symbicort: 'budesonide',
  seretide: 'fluticasone',
  advair: 'fluticasone',
  flovent: 'fluticasone',
  spiriva: 'tiotropium',
  singulair: 'montelukast',
  coumadin: 'warfarin',
  eliquis: 'apixaban',
  xarelto: 'rivaroxaban',
  pradaxa: 'dabigatran',
  plavix: 'clopidogrel',
  brilinta: 'ticagrelor',
  lovenox: 'enoxaparin',
  clexane: 'enoxaparin',
  lasix: 'furosemide',
  lasilix: 'furosemide',
  aldactone: 'spironolactone',
  norvasc: 'amlodipine',
  amlor: 'amlodipine',
  cozaar: 'losartan',
  diovan: 'valsartan',
  lopressor: 'metoprolol',
  toprol: 'metoprolol',
  tenormin: 'atenolol',
  coreg: 'carvedilol',
  lipitor: 'atorvastatin',
  crestor: 'rosuvastatin',
  zocor: 'simvastatin',
  tahor: 'atorvastatin',
  glucophage: 'metformin',
  januvia: 'sitagliptin',
  jardiance: 'empagliflozin',
  forxiga: 'dapagliflozin',
  farxiga: 'dapagliflozin',
  invokana: 'canagliflozin',
  ozempic: 'semaglutide',
  wegovy: 'semaglutide',
  rybelsus: 'semaglutide',
  victoza: 'liraglutide',
  saxenda: 'liraglutide',
  trulicity: 'dulaglutide',
  mounjaro: 'tirzepatide',
  lantus: 'insulin',
  humalog: 'insulin',
  novolog: 'insulin',
  novorapid: 'insulin',
  levemir: 'insulin',
  prilosec: 'omeprazole',
  losec: 'omeprazole',
  mopral: 'omeprazole',
  nexium: 'esomeprazole',
  inexium: 'esomeprazole',
  prevacid: 'lansoprazole',
  protonix: 'pantoprazole',
  pantoloc: 'pantoprazole',
  zantac: 'ranitidine',
  pepcid: 'famotidine',
  zofran: 'ondansetron',
  imodium: 'loperamide',
  motilium: 'domperidone',
  zoloft: 'sertraline',
  prozac: 'fluoxetine',
  paxil: 'paroxetine',
  deroxat: 'paroxetine',
  lexapro: 'escitalopram',
  seroplex: 'escitalopram',
  celexa: 'citalopram',
  effexor: 'venlafaxine',
  cymbalta: 'duloxetine',
  wellbutrin: 'bupropion',
  remeron: 'mirtazapine',
  valium: 'diazepam',
  ativan: 'lorazepam',
  xanax: 'alprazolam',
  klonopin: 'clonazepam',
  rivotril: 'clonazepam',
  ambien: 'zolpidem',
  stilnox: 'zolpidem',
  imovane: 'zopiclone',
  zyprexa: 'olanzapine',
  seroquel: 'quetiapine',
  risperdal: 'risperidone',
  abilify: 'aripiprazole',
  haldol: 'haloperidol',
  lamictal: 'lamotrigine',
  depakote: 'valproate',
  depakine: 'valproate',
  keppra: 'levetiracetam',
  dilantin: 'phenytoin',
  neurontin: 'gabapentin',
  lyrica: 'pregabalin',
  tegretol: 'carbamazepine',
  topamax: 'topiramate',
  imitrex: 'sumatriptan',
  imigran: 'sumatriptan',
  ritalin: 'methylphenidate',
  concerta: 'methylphenidate',
  aricept: 'donepezil',
  sinemet: 'levodopa',
  deltasone: 'prednisone',
  cortancyl: 'prednisone',
  medrol: 'methylprednisolone',
  synthroid: 'levothyroxine',
  levoxyl: 'levothyroxine',
  levothyrox: 'levothyroxine',
  eltroxin: 'levothyroxine',
  zyrtec: 'cetirizine',
  claritin: 'loratadine',
  clarityne: 'loratadine',
  allegra: 'fexofenadine',
  benadryl: 'diphenhydramine',
  phenergan: 'promethazine',
  atarax: 'hydroxyzine',
  flomax: 'tamsulosin',
  proscar: 'finasteride',
  propecia: 'finasteride',
  viagra: 'sildenafil',
  cialis: 'tadalafil',
  humira: 'adalimumab',
  enbrel: 'etanercept',
  remicade: 'infliximab',
  rituxan: 'rituximab',
  mabthera: 'rituximab',
  actemra: 'tocilizumab',
  stelara: 'ustekinumab',
  cosentyx: 'secukinumab',
  xeljanz: 'tofacitinib',
  plaquenil: 'hydroxychloroquine',
  imuran: 'azathioprine',
  cellcept: 'mycophenolate',
  prograf: 'tacrolimus',
  neoral: 'ciclosporin',
  prolia: 'denosumab',
  fosamax: 'alendronate',
  zyloric: 'allopurinol',
  zyloprim: 'allopurinol',
  augmentin: 'amoxicillin-clavulanate',
  zithromax: 'azithromycin',
  cipro: 'ciprofloxacin',
  bactrim: 'co-trimoxazole',
  flagyl: 'metronidazole',
  epipen: 'epinephrine',
  narcan: 'naloxone',
  lipantil: 'fenofibrate',
}

// --- build a single whole-word matcher (compiled once) ---------------------------------
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// termLower -> { generic, isBrand }; generic is always the canonical INN spelling.
const INDEX = new Map()
for (const g of GENERICS) INDEX.set(g.toLowerCase(), { generic: g.toLowerCase(), isBrand: false })
for (const [alias, canonical] of Object.entries(ALIASES)) {
  if (!INDEX.has(alias.toLowerCase())) INDEX.set(alias.toLowerCase(), { generic: canonical.toLowerCase(), isBrand: false })
}
for (const [brand, canonical] of Object.entries(BRANDS)) {
  INDEX.set(brand.toLowerCase(), { generic: canonical.toLowerCase(), isBrand: true })
}

// Longest term first so multi-word / compound names win over their fragments.
const ALL_TERMS = [...INDEX.keys()].sort((a, b) => b.length - a.length)
const MATCH_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${ALL_TERMS.map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`,
  'giu',
)

// Detect medications in `text`. Case-insensitive, whole-word. Returns
// [{ term, generic, isBrand }] deduped by (matched-text, generic).
export function detectMedications(text) {
  if (typeof text !== 'string' || !text.trim()) return []
  const out = []
  const seen = new Set()
  for (const m of text.matchAll(MATCH_RE)) {
    const matched = m[0]
    const entry = INDEX.get(matched.toLowerCase())
    if (!entry) continue
    const key = `${matched.toLowerCase()}::${entry.generic}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ term: matched, generic: entry.generic, isBrand: entry.isBrand })
  }
  return out
}
