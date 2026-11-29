import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const USDA_API_BASE = 'https://api.nal.usda.gov/fdc/v1';
const USDA_DOWNLOADS_PAGE = 'https://fdc.nal.usda.gov/download-datasets';

// Targeted search terms for Kenyan / specialty / branded Zucchini items so USDA matches cleanly
export const CATALOG_USDA_SEARCH_OVERRIDES = {
  // Proteins
  68625784832160: { query: 'Chicken breast boneless skinless raw', mustInclude: ['chicken', 'breast', 'raw'], mustExclude: ['cooked', 'roasted', 'breaded', 'bologna', 'turkey'], preferRaw: true },
  68626179817632: { query: 'Chicken broilers or fryers thigh meat only raw', mustInclude: ['chicken', 'thigh', 'raw'], mustExclude: ['cooked', 'roasted', 'bologna'], preferRaw: true },
  68626209144992: { query: 'Chicken broilers or fryers drumstick meat only raw', mustInclude: ['chicken', 'drumstick', 'raw'], mustExclude: ['cooked', 'roasted', 'fried'], preferRaw: true },
  68626333794464: { query: 'Chicken broilers or fryers meat and skin raw', mustInclude: ['chicken', 'broilers', 'meat and skin', 'raw'], mustExclude: ['cooked', 'roasted', 'giblets'], preferRaw: true },
  68625914658976: { query: 'Chicken ground raw', mustInclude: ['chicken', 'ground', 'raw'], mustExclude: ['turkey', 'cooked'], preferRaw: true },
  68626275106976: { query: 'Chicken broilers or fryers breast skinless boneless meat only raw', mustInclude: ['chicken', 'breast', 'raw'], mustExclude: ['cooked', 'bologna'], preferRaw: true },
  68626306695328: { query: 'Chicken broilers or fryers breast skinless boneless meat only raw', mustInclude: ['chicken', 'breast', 'raw'], mustExclude: ['cooked', 'bologna'], preferRaw: true },
  58800270737568: { query: 'Chicken sausage pork beef cooked', mustInclude: ['sausage', 'chicken'], mustExclude: ['biscuit', 'pizza'], preferRaw: false },
  51849485779104: { query: 'Egg whole raw fresh', mustInclude: ['egg', 'whole', 'raw'], mustExclude: ['turkey', 'duck', 'quail', 'goose', 'dried', 'frozen'], preferRaw: true },
  51849485811872: { query: 'Egg whole raw fresh', mustInclude: ['egg', 'whole', 'raw'], mustExclude: ['turkey', 'duck', 'quail', 'goose', 'dried', 'frozen'], preferRaw: true },
  46149588549792: { query: 'Fish tuna light canned in oil drained solids', mustInclude: ['fish', 'tuna', 'canned', 'oil'], mustExclude: ['salad', 'fresh'], preferRaw: false },
  46149688361120: { query: 'Fish sardine Atlantic canned in oil drained solids', mustInclude: ['fish', 'sardine', 'canned'], mustExclude: [], preferRaw: false },
  51744615858336: { query: 'Tofu raw firm prepared with calcium sulfate', mustInclude: ['tofu', 'firm'], mustExclude: ['fried', 'mayonnaise', 'yogurt'], preferRaw: true },
  68185201049760: { query: 'Veggie burgers or soyburgers unprepared', mustInclude: ['soyburgers', 'unprepared'], mustExclude: ['cooked'], preferRaw: false },
  13930210099261: { query: 'Mung beans mature seeds raw', mustInclude: ['mung', 'beans', 'raw'], mustExclude: ['sprouted', 'cooked'], preferRaw: true },
  39813626232992: { query: 'Chickpeas garbanzo beans mature seeds canned drained solids', mustInclude: ['chickpeas', 'canned'], mustExclude: ['flour'], preferRaw: false },
  44623913418912: { query: 'Soybeans mature seeds raw', mustInclude: ['soybeans', 'mature', 'raw'], mustExclude: ['sprouted', 'cooked', 'roasted', 'flour', 'milk'], preferRaw: true },
  34946063499424: { query: 'Beans kidney red mature seeds canned solids and liquids', mustInclude: ['beans', 'kidney', 'red', 'canned'], mustExclude: [], preferRaw: false },
  45801989537952: { query: 'Peas green raw', mustInclude: ['peas', 'green', 'raw'], mustExclude: ['sprouted', 'pod', 'edible-podded'], preferRaw: true },
  45801940713632: { query: 'Peas split mature seeds raw', mustInclude: ['peas', 'split', 'raw'], mustExclude: ['cooked', 'soup'], preferRaw: true },
  34946035450016: { query: 'Lentils raw', mustInclude: ['lentils', 'raw'], mustExclude: ['sprouted', 'cooked', 'soup'], preferRaw: true },
  34965463695520: { query: 'Lentils raw', mustInclude: ['lentils', 'raw'], mustExclude: ['sprouted', 'cooked', 'soup'], preferRaw: true },
  33029990285450: { query: 'Lentils raw', mustInclude: ['lentils', 'raw'], mustExclude: ['sprouted', 'cooked', 'soup'], preferRaw: true },
  7419227209789: { query: 'Peanuts all types raw', mustInclude: ['peanuts', 'raw'], mustExclude: ['oil', 'butter', 'flour', 'candies'], preferRaw: true },
  37782659432608: { query: 'Nuts cashew nuts raw', mustInclude: ['cashew', 'raw'], mustExclude: ['butter', 'milk'], preferRaw: true },
  58197723807904: { query: 'Chili con carne with beans canned entree', mustInclude: ['chili con carne', 'beans'], mustExclude: ['spice', 'powder'], preferRaw: false },
  48764528918688: { query: 'Peanut butter smooth style', mustInclude: ['peanut butter', 'smooth'], mustExclude: ['sauce', 'cookie', 'candy'], preferRaw: false },

  // Produce
  7419222818877: { query: 'Onions red raw', mustInclude: ['onions', 'raw'], mustExclude: ['crackers', 'soup', 'dehydrated', 'powder', 'rings', 'spring'], preferRaw: true },
  7419219640381: { query: 'Tomatoes red ripe raw year round average', mustInclude: ['tomatoes', 'red', 'raw'], mustExclude: ['canned', 'paste', 'sauce', 'sun-dried', 'powder', 'juice'], preferRaw: true },
  35886113783968: { query: 'Tomatoes red ripe raw year round average', mustInclude: ['tomatoes', 'red', 'raw'], mustExclude: ['canned', 'paste', 'sauce'], preferRaw: true },
  41433457459360: { query: 'Garlic raw', mustInclude: ['garlic', 'raw'], mustExclude: ['powder', 'bread', 'sauce'], preferRaw: true },
  7419230945341: { query: 'Collards raw', mustInclude: ['collards', 'raw'], mustExclude: ['cooked', 'frozen', 'canned'], preferRaw: true },
  31198357422218: { query: 'Spinach raw', mustInclude: ['spinach', 'raw'], mustExclude: ['cooked', 'frozen', 'canned'], preferRaw: true },
  7419227144253: { query: 'Avocados raw all commercial varieties', mustInclude: ['avocado', 'raw'], mustExclude: ['oil'], preferRaw: true },
  7419230879805: { query: 'Cabbage raw', mustInclude: ['cabbage', 'raw'], mustExclude: ['chinese', 'red', 'savoy', 'cooked', 'kimchi'], preferRaw: true },
  34554511818912: { query: 'Squash winter butternut raw', mustInclude: ['squash', 'butternut', 'raw'], mustExclude: ['cooked', 'frozen'], preferRaw: true },
  31018896687242: { query: 'Plantains green raw', mustInclude: ['plantain', 'raw'], mustExclude: ['cooked', 'fried', 'chips'], preferRaw: true },
  67630008828064: { query: 'Plantains yellow raw', mustInclude: ['plantain', 'raw'], mustExclude: ['cooked', 'fried', 'chips'], preferRaw: true },
  35245324861600: { query: 'Potatoes white flesh and skin raw', mustInclude: ['potatoes', 'raw'], mustExclude: ['sweet', 'chips', 'flour', 'fries', 'mashed', 'baked'], preferRaw: true },
  8723260244029: { query: 'Sweet potato raw unprepared', mustInclude: ['sweet potato', 'raw'], mustExclude: ['cooked', 'baked', 'canned', 'chips'], preferRaw: true },
  40961591050400: { query: 'Mushrooms white raw', mustInclude: ['mushroom', 'raw'], mustExclude: ['cooked', 'canned', 'soup', 'dried'], preferRaw: true },
  34519761682592: { query: 'Squash summer zucchini includes skin raw', mustInclude: ['zucchini', 'raw'], mustExclude: ['cooked', 'bread', 'dried'], preferRaw: true },
  34584885100704: { query: 'Peppers sweet red raw', mustInclude: ['peppers', 'sweet', 'raw'], mustExclude: ['chili', 'jalapeno', 'powder', 'cooked'], preferRaw: true },
  34584837619872: { query: 'Carrots raw', mustInclude: ['carrots', 'raw'], mustExclude: ['cooked', 'juice', 'canned', 'dehydrated', 'cake'], preferRaw: true },
  34554505592992: { query: 'Broccoli raw', mustInclude: ['broccoli', 'raw'], mustExclude: ['cooked', 'frozen', 'raab', 'soup'], preferRaw: true },
  34584849973408: { query: 'Cauliflower raw', mustInclude: ['cauliflower', 'raw'], mustExclude: ['cooked', 'frozen', 'pickled'], preferRaw: true },
  34584944410784: { query: 'Eggplant raw', mustInclude: ['eggplant', 'raw'], mustExclude: ['cooked', 'pickled'], preferRaw: true },
  42650279674016: { query: 'Beans snap green raw', mustInclude: ['beans', 'snap', 'green', 'raw'], mustExclude: ['cooked', 'canned', 'frozen'], preferRaw: true },
  41378197209248: { query: 'Okra raw', mustInclude: ['okra', 'raw'], mustExclude: ['cooked', 'frozen', 'fried'], preferRaw: true },
  58575660613792: { query: 'Cucumber with peel raw', mustInclude: ['cucumber', 'raw'], mustExclude: ['pickled'], preferRaw: true },
  34585034850464: { query: 'Lemons raw without peel', mustInclude: ['lemons', 'raw'], mustExclude: ['juice', 'pie', 'curd', 'lemonade', 'candied'], preferRaw: true },
  34584972755104: { query: 'Ginger root raw', mustInclude: ['ginger', 'root', 'raw'], mustExclude: ['ground', 'ale', 'tea'], preferRaw: true },
  7419231830077: { query: 'Parsley fresh', mustInclude: ['parsley', 'fresh'], mustExclude: ['dried'], preferRaw: true },
  36652917686432: { query: 'Basil fresh', mustInclude: ['basil', 'fresh'], mustExclude: ['dried', 'pesto'], preferRaw: true },
  8701962420285: { query: 'Peppermint fresh', mustInclude: ['peppermint', 'fresh'], mustExclude: ['oil', 'tea', 'candy'], preferRaw: true },
  7419232288829: { query: 'Dill weed fresh', mustInclude: ['dill', 'fresh'], mustExclude: ['dried', 'pickle'], preferRaw: true },
  7419231797309: { query: 'Rosemary fresh', mustInclude: ['rosemary', 'fresh'], mustExclude: ['dried'], preferRaw: true },
  68647857979552: { query: 'Lettuce iceberg includes crisphead types raw', mustInclude: ['lettuce', 'iceberg', 'raw'], mustExclude: [], preferRaw: true },
  34554452476064: { query: 'Beets raw', mustInclude: ['beets', 'raw'], mustExclude: ['cooked', 'canned', 'greens'], preferRaw: true },
  41436307292320: { query: 'Pumpkin raw', mustInclude: ['pumpkin', 'raw'], mustExclude: ['pie', 'seeds', 'canned', 'cooked'], preferRaw: true },
  34075395227786: { query: 'Onions spring or scallions includes tops and bulb raw', mustInclude: ['onions', 'spring', 'raw'], mustExclude: ['cooked'], preferRaw: true },
  34584983142560: { query: 'Peppers hot chili green raw', mustInclude: ['peppers', 'hot chili', 'raw'], mustExclude: ['canned', 'powder', 'sauce'], preferRaw: true },
  31198369349770: { query: 'Kale raw', mustInclude: ['kale', 'raw'], mustExclude: ['cooked', 'frozen'], preferRaw: true },
  13896043692093: { query: 'Amaranth leaves raw', mustInclude: ['amaranth', 'leaves', 'raw'], mustExclude: ['grain', 'cooked'], preferRaw: true },
  31018906386570: { query: 'Taro raw', mustInclude: ['taro', 'raw'], mustExclude: ['leaves', 'cooked', 'chips'], preferRaw: true },
  9018567360573: { query: 'Mangos raw', mustInclude: ['mango', 'raw'], mustExclude: ['dried', 'juice'], preferRaw: true },
  7419229962301: { query: 'Bananas raw', mustInclude: ['bananas', 'raw'], mustExclude: ['dehydrated', 'chips', 'bread'], preferRaw: true },
  13932019286077: { query: 'Corn sweet yellow raw', mustInclude: ['corn', 'sweet', 'raw'], mustExclude: ['canned', 'flour', 'starch', 'oil', 'syrup'], preferRaw: true },
  7419223441469: { query: 'Pineapple raw all varieties', mustInclude: ['pineapple', 'raw'], mustExclude: ['canned', 'juice'], preferRaw: true },
  47710743691424: { query: 'Passion-fruit granadilla purple raw', mustInclude: ['passion', 'raw'], mustExclude: ['juice'], preferRaw: true },

  // Dairy
  51494879428768: { query: 'Cheese cheddar', mustInclude: ['cheese', 'cheddar'], mustExclude: ['lowfat', 'fat free', 'imitation', 'sauce'], preferRaw: false },
  8842431103037: { query: 'Cheese mozzarella whole milk', mustInclude: ['cheese', 'mozzarella'], mustExclude: ['nonfat', 'pizza', 'substitute'], preferRaw: false },
  48001216086176: { query: 'Cheese feta', mustInclude: ['cheese', 'feta'], mustExclude: [], preferRaw: false },
  48001209106592: { query: 'Cheese queso fresco', mustInclude: ['cheese'], mustExclude: ['lowfat', 'fat free', 'spread', 'sauce'], preferRaw: false },
  48841904062624: { query: 'Cheese queso fresco', mustInclude: ['cheese'], mustExclude: ['lowfat', 'fat free', 'spread', 'sauce'], preferRaw: false },
  51494884245664: { query: 'Cheese gouda', mustInclude: ['cheese', 'gouda'], mustExclude: [], preferRaw: false },
  52644193730720: { query: 'Cheese parmesan hard', mustInclude: ['cheese', 'parmesan', 'hard'], mustExclude: ['reduced'], preferRaw: false },
  13239893950525: { query: 'Cheese cottage lowfat 2% milkfat', mustInclude: ['cheese', 'cottage'], mustExclude: ['fruit'], preferRaw: false },
  34545437606048: { query: 'Yogurt Greek plain whole milk', mustInclude: ['yogurt', 'greek', 'plain'], mustExclude: ['fruit', 'vanilla', 'strawberry'], preferRaw: false },
  33954278047882: { query: 'Yogurt Greek plain nonfat', mustInclude: ['yogurt', 'greek', 'plain'], mustExclude: ['fruit', 'vanilla', 'strawberry'], preferRaw: false },
  67808985776288: { query: 'Yogurt Greek plain whole milk', mustInclude: ['yogurt', 'greek', 'plain'], mustExclude: ['fruit', 'vanilla', 'strawberry'], preferRaw: false },
  58732248957088: { query: 'Cream fluid half and half', mustInclude: ['cream', 'fluid'], mustExclude: ['sour', 'ice cream', 'whipped', 'cheese'], preferRaw: false },
  67738947649696: { query: 'Milk buttermilk fluid cultured lowfat', mustInclude: ['buttermilk', 'fluid'], mustExclude: ['biscuit', 'pancake', 'dried'], preferRaw: false },

  // Pantry & grains
  37343312085152: { query: 'Oil sunflower linoleic', mustInclude: ['oil', 'sunflower'], mustExclude: ['seeds'], preferRaw: false },
  46919944241312: { query: 'Oil olive salad or cooking', mustInclude: ['oil', 'olive'], mustExclude: ['olives'], preferRaw: false },
  8882903842877: { query: 'Oil sesame salad or cooking', mustInclude: ['oil', 'sesame'], mustExclude: ['seeds'], preferRaw: false },
  31185969315978: { query: 'Cereals oats regular and quick dry', mustInclude: ['oats', 'dry'], mustExclude: ['cooked', 'instant', 'bread', 'cookie', 'bar'], preferRaw: false },
  43451059110048: { query: 'Cereals oats regular and quick dry', mustInclude: ['oats', 'dry'], mustExclude: ['cooked', 'instant', 'bread', 'cookie', 'bar'], preferRaw: false },
  45516821332128: { query: 'Oat flour partially debranned', mustInclude: ['oat flour'], mustExclude: ['bread'], preferRaw: false },
  67811505897632: { query: 'Wheat flour white all-purpose enriched', mustInclude: ['flour', 'all-purpose'], mustExclude: ['bread', 'cake'], preferRaw: false },
  35036154724512: { query: 'Nuts coconut milk canned', mustInclude: ['coconut milk', 'canned'], mustExclude: ['frozen', 'powder', 'beverage'], preferRaw: false },
  31773118857354: { query: 'Nuts coconut meat dried desiccated not sweetened', mustInclude: ['coconut', 'dried', 'not sweetened'], mustExclude: ['oil', 'milk', 'cream'], preferRaw: false },
  67812094345376: { query: 'Pasta dry enriched', mustInclude: ['pasta', 'dry', 'enriched'], mustExclude: ['cooked', 'canned', 'gluten-free'], preferRaw: false },
  43623191773344: { query: 'Pasta dry enriched', mustInclude: ['pasta', 'dry', 'enriched'], mustExclude: ['cooked', 'canned', 'gluten-free'], preferRaw: false },
  43623334019232: { query: 'Pasta dry enriched', mustInclude: ['pasta', 'dry', 'enriched'], mustExclude: ['cooked', 'canned', 'gluten-free'], preferRaw: false },
  67812091166880: { query: 'Pasta dry enriched', mustInclude: ['pasta', 'dry', 'enriched'], mustExclude: ['cooked', 'canned', 'gluten-free'], preferRaw: false },
  42389754839200: { query: 'Noodles japanese somen dry', mustInclude: ['noodles', 'dry'], mustExclude: ['cooked', 'soup', 'egg'], preferRaw: false },
  35554517254304: { query: 'Couscous dry', mustInclude: ['couscous', 'dry'], mustExclude: ['cooked'], preferRaw: false },
  42392919605408: { query: 'Quinoa uncooked', mustInclude: ['quinoa', 'uncooked'], mustExclude: ['cooked', 'flour'], preferRaw: false },
  67814265618592: { query: 'Rice white medium-grain raw enriched', mustInclude: ['rice', 'white', 'raw'], mustExclude: ['flour', 'bran', 'cooked', 'cakes'], preferRaw: true },
  67814289408160: { query: 'Rice white medium-grain raw enriched', mustInclude: ['rice', 'white', 'raw'], mustExclude: ['flour', 'bran', 'cooked', 'cakes'], preferRaw: true },
  45745165795488: { query: 'Rice white short-grain raw', mustInclude: ['rice', 'white', 'short-grain', 'raw'], mustExclude: ['flour', 'bran', 'cooked'], preferRaw: true },
  41322931650720: { query: 'Oat milk unsweetened plain refrigerated', mustInclude: ['oat milk', 'unsweetened'], mustExclude: ['cheese', 'powder', 'condensed', 'chocolate'], preferRaw: false },
  34614038397088: { query: 'Soymilk original and vanilla unfortified', mustInclude: ['soymilk'], mustExclude: ['powder', 'yogurt'], preferRaw: false },
  7419218395197: { query: 'Corn sweet white raw', mustInclude: ['corn', 'sweet', 'white', 'raw'], mustExclude: ['flour', 'oil', 'starch', 'canned'], preferRaw: true },
  67786999038112: { query: 'Tomatoes red ripe canned packed in tomato juice', mustInclude: ['tomatoes', 'canned'], mustExclude: ['paste', 'soup', 'fish', 'sardine'], preferRaw: false },
  30916771479690: { query: 'Seeds sesame butter tahini from roasted and toasted kernels', mustInclude: ['tahini'], mustExclude: [], preferRaw: false },
  13193832628285: { query: 'Seeds sesame seeds whole dried', mustInclude: ['sesame seeds', 'whole', 'dried'], mustExclude: ['oil', 'butter'], preferRaw: false },
  8852997111869: { query: 'Seeds chia seeds dried', mustInclude: ['chia seeds'], mustExclude: [], preferRaw: false },
  44549595988128: { query: 'Honey', mustInclude: ['honey'], mustExclude: ['bread', 'cereal', 'ham', 'mustard', 'nut', 'melons', 'honeydew'], preferRaw: false },
  52841977512096: { query: 'Vinegar cider', mustInclude: ['vinegar', 'cider'], mustExclude: [], preferRaw: false },
  40013218218144: { query: 'Cereals ready-to-eat granola homemade', mustInclude: ['granola', 'homemade'], mustExclude: ['bar'], preferRaw: false },

  // Bakery
  43586449309856: { query: 'Bread whole-wheat commercially prepared', mustInclude: ['bread', 'whole-wheat'], mustExclude: ['pita', 'crumbs', 'toasted', 'reduced'], preferRaw: false },
  41957164941472: { query: 'Bread rye', mustInclude: ['bread', 'rye'], mustExclude: ['crackers', 'toasted'], preferRaw: false },
  34086315557002: { query: 'Bread pita white enriched', mustInclude: ['bread', 'pita', 'white'], mustExclude: ['whole-wheat'], preferRaw: false },
  43634719686816: { query: 'Tortillas ready-to-bake or -fry flour', mustInclude: ['tortillas', 'flour'], mustExclude: ['corn', 'chips'], preferRaw: false },
  43634719719584: { query: 'Tortillas ready-to-bake or -fry flour', mustInclude: ['tortillas', 'flour'], mustExclude: ['corn', 'chips'], preferRaw: false },
  42816299303072: { query: 'Bread pita white enriched', mustInclude: ['bread', 'pita'], mustExclude: [], preferRaw: false },
  42653864624288: { query: 'Bread chapati or roti', mustInclude: ['chapati'], mustExclude: [], preferRaw: false },
  67709013131424: { query: 'Rolls hamburger or hotdog plain', mustInclude: ['rolls', 'hamburger'], mustExclude: ['gluten-free'], preferRaw: false },
  37029934923936: { query: 'Bread crumbs dry grated plain', mustInclude: ['bread crumbs'], mustExclude: ['seasoned'], preferRaw: false },
  14009921110077: { query: 'Bread french or vienna includes sourdough', mustInclude: ['bread', 'sourdough'], mustExclude: [], preferRaw: false },
  67740747694240: { query: 'Rolls dinner plain commercially prepared', mustInclude: ['rolls', 'dinner', 'plain'], mustExclude: [], preferRaw: false },

  // Spices & sauces
  44655827124384: { query: 'Spices pepper black', mustInclude: ['spices', 'pepper', 'black'], mustExclude: ['yogurt'], preferRaw: false },
  43001750257824: { query: 'Spices paprika', mustInclude: ['spices', 'paprika'], mustExclude: [], preferRaw: false },
  42993202626720: { query: 'Spices cumin seed', mustInclude: ['spices', 'cumin'], mustExclude: [], preferRaw: false },
  36653145522336: { query: 'Spices curry powder', mustInclude: ['spices', 'curry powder'], mustExclude: [], preferRaw: false },
  43001819660448: { query: 'Spices turmeric ground', mustInclude: ['spices', 'turmeric'], mustExclude: [], preferRaw: false },
  42993204297888: { query: 'Spices coriander seed', mustInclude: ['spices', 'coriander'], mustExclude: [], preferRaw: false },
  42993198923936: { query: 'Spices cinnamon ground', mustInclude: ['spices', 'cinnamon'], mustExclude: ['bread'], preferRaw: false },
  44656163979424: { query: 'Spices coriander seed', mustInclude: ['spices', 'coriander'], mustExclude: [], preferRaw: false },
  30365999988874: { query: 'Spices oregano dried', mustInclude: ['spices', 'oregano', 'dried'], mustExclude: [], preferRaw: false },
  30365995827338: { query: 'Spices thyme dried', mustInclude: ['spices', 'thyme', 'dried'], mustExclude: [], preferRaw: false },
  50663335755936: { query: 'Spices pepper red or cayenne', mustInclude: ['spices', 'pepper', 'red'], mustExclude: [], preferRaw: false },
  30916704239754: { query: 'Sauce pesto basil', mustInclude: ['pesto'], mustExclude: [], preferRaw: false },
  46822869467296: { query: 'Sauce hot chile pepper', mustInclude: ['sauce', 'pepper'], mustExclude: ['pasta', 'pizza', 'cheese'], preferRaw: false },
  47589955666080: { query: 'Sauce chili peppers red', mustInclude: ['chili', 'sauce'], mustExclude: ['con carne', 'beans'], preferRaw: false },
  34915057533088: { query: 'Soy sauce made from soy tamari', mustInclude: ['soy sauce'], mustExclude: [], preferRaw: false },
  56994846834848: { query: 'Sauce teriyaki ready-to-serve', mustInclude: ['sauce', 'teriyaki'], mustExclude: [], preferRaw: false },
  32737247494282: { query: 'Mustard prepared yellow', mustInclude: ['mustard', 'prepared'], mustExclude: ['greens', 'seed', 'honey'], preferRaw: false },
  43111787266208: { query: 'Soup bouillon cubes and granules', mustInclude: ['bouillon'], mustExclude: [], preferRaw: false },
  43478428024992: { query: 'Vinegar distilled', mustInclude: ['vinegar', 'distilled'], mustExclude: [], preferRaw: false },
  47462799966368: { query: 'Tomato products canned paste without salt added', mustInclude: ['tomato', 'paste'], mustExclude: ['fish', 'sardine'], preferRaw: false },
  58732255608992: { query: 'Salad dressing mayonnaise regular', mustInclude: ['mayonnaise', 'regular'], mustExclude: ['tofu', 'imitation', 'light'], preferRaw: false },
  34484957708448: { query: 'Sauce sweet and sour', mustInclude: ['sauce', 'sweet and sour'], mustExclude: [], preferRaw: false },
};

const NEGATIVE_FOOD_WORDS = [
  'babyfood',
  'infant',
  'formula',
  'crackers',
  'cracker',
  'chips',
  'pretzels',
  'candy',
  'cookie',
  'cookies',
  'cake',
  'pie',
  'frozen',
  'fast foods',
  'restaurant',
  'mcdonald',
  'wendy',
  'burger king',
  'pizza',
  'soup, cream',
  'salad dressing',
  'pudding',
  'ice cream',
  'cereal',
  'breakfast bar',
];

export function extractUsdaMacros(food) {
  if (!food || !Array.isArray(food.foodNutrients)) return null;

  const findNutrient = (numbers, requiredUnit) => {
    for (const num of numbers) {
      const hit = food.foodNutrients.find((n) => {
        const nNum = String(n.nutrientNumber ?? n.nutrient?.number ?? '');
        const nUnit = String(n.unitName ?? n.nutrient?.unitName ?? '').toUpperCase();
        if (nNum !== num) return false;
        if (requiredUnit && nUnit && nUnit !== requiredUnit) return false;
        return Number.isFinite(Number(n.value ?? n.amount));
      });
      if (hit) {
        return Number(hit.value ?? hit.amount);
      }
    }
    return null;
  };

  const kcal = findNutrient(['208', '957', '958'], 'KCAL');
  const protein = findNutrient(['203'], 'G');
  const fat = findNutrient(['204'], 'G');
  const carbs = findNutrient(['205'], 'G');

  if (kcal === null || protein === null) return null;

  return {
    fdcId: Number(food.fdcId),
    description: String(food.description || '').trim(),
    dataType: String(food.dataType || '').trim(),
    kcalPer100g: Math.round(kcal * 10) / 10,
    proteinPer100g: Math.round(protein * 10) / 10,
    fatPer100g: fat !== null ? Math.round(fat * 10) / 10 : 0,
    carbsPer100g: carbs !== null ? Math.round(carbs * 10) / 10 : 0,
  };
}

export function deriveSearchSpecForCatalogItem(item) {
  const override = CATALOG_USDA_SEARCH_OVERRIDES[Number(item.id)];
  if (override) {
    return override;
  }

  // Fallback automatic cleaner for any newly added Zucchini SKU in daily sync
  const cleaned = String(item.name || '')
    .split(' - ')[0]
    .replace(/\(.*?\)/g, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*(?:kg|g|ml|l|pcs|pieces|pack|pk)\b/gi, ' ')
    .replace(/\b(?:per kg|per bunch|per piece|appx\.?|packed|local|homemade|home made|zucchini|tropical heat|farmhouse|isinya|abony|browns|rummo|scotti|la molisana|enkaitoong|kentaste|nuziwa|tiramisu|festive|john west)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const words = cleaned
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length >= 3);

  return {
    query: cleaned || item.name,
    mustInclude: words.slice(0, 2),
    mustExclude: [],
    preferRaw: item.cat === 'produce' || item.cat === 'protein',
  };
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWordOrPhrase(text, term) {
  const escaped = escapeRegExp(String(term).toLowerCase().trim());
  const re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
  return re.test(text);
}

export function scoreUsdaCandidate(food, spec) {
  const macros = extractUsdaMacros(food);
  if (!macros) return -Infinity;

  const descLower = macros.description.toLowerCase();

  // Strictly enforce required keywords and exclusion keywords using word boundaries
  for (const req of spec.mustInclude || []) {
    const reqLower = req.toLowerCase();
    if (!hasWordOrPhrase(descLower, reqLower) && !descLower.includes(reqLower)) {
      return -Infinity;
    }
  }
  for (const exc of spec.mustExclude || []) {
    if (hasWordOrPhrase(descLower, exc)) {
      return -Infinity;
    }
  }

  let score = 0;

  // Strongly prefer reference datasets over branded packaged items
  if (macros.dataType === 'Foundation') score += 45;
  else if (macros.dataType === 'SR Legacy') score += 35;
  else if (macros.dataType === 'Survey (FNDDS)') score += 18;
  else if (macros.dataType === 'Branded') score += 4;

  const queryTerms = String(spec.query || '')
    .toLowerCase()
    .split(/[^a-z0-9%]+/)
    .filter((w) => w.length >= 2);

  for (const term of queryTerms) {
    if (hasWordOrPhrase(descLower, term)) score += 14;
  }

  if (spec.preferRaw) {
    if (/\braw\b|\bfresh\b|\bunprepared\b/.test(descLower)) score += 24;
    if (/\bfried\b|\bbreaded\b|\bcanned\b|\bdried\b|\bdehydrated\b|\bpowder\b|\broasted\b/.test(descLower)) {
      score -= 22;
    }
  } else {
    if (/\braw\b|\bfresh\b/.test(descLower)) score += 4;
  }

  for (const bad of NEGATIVE_FOOD_WORDS) {
    if (hasWordOrPhrase(descLower, bad) && !String(spec.query).toLowerCase().includes(bad)) {
      score -= 80;
    }
  }

  // Concise canonical names rank above hyper-specific sub-variants
  score -= Math.min(25, Math.floor(macros.description.length / 7));
  return score;
}

export function pickBestUsdaFood(pool, item) {
  const spec = deriveSearchSpecForCatalogItem(item);
  let bestFood = null;
  let bestScore = -Infinity;

  for (const food of pool) {
    const score = scoreUsdaCandidate(food, spec);
    if (score > bestScore) {
      bestScore = score;
      bestFood = food;
    }
  }

  if (!bestFood || bestScore < 0) return null;
  const macros = extractUsdaMacros(bestFood);
  return macros ? { ...macros, matchScore: bestScore } : null;
}

export async function downloadOfficialUsdaDatasets() {
  const res = await fetch(USDA_DOWNLOADS_PAGE, {
    headers: { 'User-Agent': 'PikaCart/1.0 (+https://zucchini.co.ke)', Accept: 'text/html' },
  });
  if (!res.ok) {
    throw new Error(`USDA dataset page HTTP ${res.status}`);
  }
  const html = await res.text();
  const foundationMatch = html.match(/fdc-datasets\/FoodData_Central_foundation_food_json_[^"]+\.zip/);
  const srLegacyMatch = html.match(/fdc-datasets\/FoodData_Central_sr_legacy_food_json_[^"]+\.zip/);

  if (!foundationMatch || !srLegacyMatch) {
    throw new Error('Could not locate Foundation/SR Legacy JSON dataset links on USDA portal.');
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pikacart-usda-'));
  try {
    const downloadAndLoad = async (relUrl, label) => {
      const zipUrl = `https://fdc.nal.usda.gov/${relUrl}`;
      const zipRes = await fetch(zipUrl, {
        headers: { 'User-Agent': 'PikaCart/1.0' },
      });
      if (!zipRes.ok) {
        throw new Error(`Failed downloading ${label}: HTTP ${zipRes.status}`);
      }
      const zipPath = path.join(tmpDir, `${label}.zip`);
      const buf = Buffer.from(await zipRes.arrayBuffer());
      fs.writeFileSync(zipPath, buf);

      const extractDir = path.join(tmpDir, label);
      fs.mkdirSync(extractDir, { recursive: true });
      await execFileAsync('python3', ['-m', 'zipfile', '-e', zipPath, extractDir]);

      const jsonFile = fs.readdirSync(extractDir).find((f) => f.endsWith('.json'));
      if (!jsonFile) {
        throw new Error(`No JSON file found inside ${label}.zip`);
      }
      const parsed = JSON.parse(fs.readFileSync(path.join(extractDir, jsonFile), 'utf8'));
      const firstKey = Object.keys(parsed)[0];
      return Array.isArray(parsed[firstKey]) ? parsed[firstKey] : [];
    };

    const [foundationFoods, srLegacyFoods] = await Promise.all([
      downloadAndLoad(foundationMatch[0], 'foundation'),
      downloadAndLoad(srLegacyMatch[0], 'sr_legacy'),
    ]);

    return [...foundationFoods, ...srLegacyFoods];
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function fetchUsdaFoodsList(apiKey, dataType = 'Foundation', pageNumber = 1, pageSize = 200) {
  const url = `${USDA_API_BASE}/foods/list?dataType=${encodeURIComponent(dataType)}&pageSize=${pageSize}&pageNumber=${pageNumber}&api_key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    const err = new Error(`USDA list HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export async function searchUsdaFoods(apiKey, query, dataType = 'SR Legacy,Foundation', pageSize = 200) {
  const url = `${USDA_API_BASE}/foods/search?query=${encodeURIComponent(query)}&dataType=${encodeURIComponent(dataType)}&pageSize=${pageSize}&api_key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    const err = new Error(`USDA search HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  return Array.isArray(data?.foods) ? data.foods : [];
}

export async function fetchUsdaFoodsByIds(apiKey, fdcIds) {
  if (!Array.isArray(fdcIds) || fdcIds.length === 0) return [];
  const uniqueIds = Array.from(new Set(fdcIds.map((id) => Number(id)).filter(Number.isFinite))).slice(0, 20);
  if (uniqueIds.length === 0) return [];
  const url = `${USDA_API_BASE}/foods?fdcIds=${uniqueIds.join(',')}&api_key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    const err = new Error(`USDA batch HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

function parseLeadingCount(str) {
  const clean = String(str || '').trim();
  const unicodeFracs = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 0.333, '⅔': 0.667 };
  const mixedMatch = clean.match(/^(\d+)\s*([½¼¾⅓⅔])/);
  if (mixedMatch) {
    return Number(mixedMatch[1]) + (unicodeFracs[mixedMatch[2]] || 0);
  }
  const fracOnly = clean.match(/^([½¼¾⅓⅔])/);
  if (fracOnly) {
    return unicodeFracs[fracOnly[1]] || 0.5;
  }
  const numMatch = clean.match(/^(\d+(?:\.\d+)?)/);
  if (numMatch) {
    return Number(numMatch[1]);
  }
  return 1;
}

export function parseCatalogPackGrams(catalogItem) {
  if (!catalogItem) return null;
  const src = `${catalogItem.unit || ''} ${catalogItem.name || ''}`;
  const kgMatch = src.match(/(\d+(?:\.\d+)?)\s*kg\b/i);
  if (kgMatch) return Number(kgMatch[1]) * 1000;
  const gMatch = src.match(/(\d+(?:\.\d+)?)\s*g\b/i);
  if (gMatch) return Number(gMatch[1]);
  const lMatch = src.match(/(\d+(?:\.\d+)?)\s*l\b/i);
  if (lMatch) return Number(lMatch[1]) * 1000;
  const mlMatch = src.match(/(\d+(?:\.\d+)?)\s*ml\b/i);
  if (mlMatch) return Number(mlMatch[1]);
  return null;
}

const DRY_GRAIN_OR_PULSE_RE = /\b(oats|pasta|penne|fusilli|linguine|lasagne|udon|couscous|quinoa|rice|arborio|carnaroli|green gram|ndengu|lentil|daal|soya bean|split pea|whole green peas|whole white peas)\b/i;

export function estimateIngredientGrams(ingredient, catalogItem) {
  const display = String(ingredient?.display || '').trim();
  const lowerDisplay = display.toLowerCase();
  const itemNameLower = String(catalogItem?.name || '').toLowerCase();
  const qtyBase = Number.isFinite(Number(ingredient?.qty_base)) ? Number(ingredient.qty_base) : 1;

  // 1. Explicit gram/kg/ml weights in display string (e.g. "320g diced chicken", "1 can (170g) tuna")
  const explicitWeightMatch = display.match(/(\d+(?:\.\d+)?)\s*(kg|g|ml|l)\b/i);
  if (explicitWeightMatch) {
    const val = Number(explicitWeightMatch[1]);
    const unit = explicitWeightMatch[2].toLowerCase();
    let grams = unit === 'kg' || unit === 'l' ? val * 1000 : val;
    if (unit === 'ml' || unit === 'l') {
      if (/\boil\b/.test(itemNameLower)) grams *= 0.92;
      else if (/\bhoney\b/.test(itemNameLower)) grams *= 1.42;
    }

    // Dry vs cooked guard: if recipe display shows cooked cup/gram weight for a dry grain/legume pack,
    // use min(qty_base * packWeight, displayWeight) so calories match the dry nutrition entry accurately.
    const packGrams = parseCatalogPackGrams(catalogItem);
    if (packGrams && DRY_GRAIN_OR_PULSE_RE.test(`${lowerDisplay} ${itemNameLower}`)) {
      const scaledPackGrams = qtyBase * packGrams;
      if (scaledPackGrams > 0 && scaledPackGrams < grams) {
        return Math.round(scaledPackGrams * 10) / 10;
      }
    }
    return Math.round(grams * 10) / 10;
  }

  // 2. Tablespoons / Teaspoons
  if (/\btbsp\b/i.test(display)) {
    const count = parseLeadingCount(display);
    if (/\boil\b/.test(itemNameLower)) return count * 13.5;
    if (/\bhoney\b/.test(itemNameLower)) return count * 21;
    if (/\bginger\b/.test(lowerDisplay)) return count * 6;
    if (/\b(tahini|pesto|peanut butter|mayonnaise|mustard|gochujang|sriracha|teriyaki|soy sauce)\b/i.test(`${lowerDisplay} ${itemNameLower}`)) {
      return count * 16;
    }
    return count * 15;
  }
  if (/\btsp\b/i.test(display)) {
    const count = parseLeadingCount(display);
    return count * 2.5; // dried ground spices ~2.5g per tsp
  }

  // 3. Whole countable produce, bakery, proteins & cans
  const count = parseLeadingCount(display);
  if (/\begg\b|\beggs\b/.test(lowerDisplay)) return count * 50;
  if (/\bavocado\b/.test(lowerDisplay)) return count * 150;
  if (/\bonion\b/.test(lowerDisplay)) return count * 150;
  if (/\btomato(?:es)?\b/.test(lowerDisplay)) return count * 125;
  if (/\bbell peppers?\b|\bpepper\b/.test(lowerDisplay)) return count * 120;
  if (/\bcucumber\b/.test(lowerDisplay)) return count * 300;
  if (/\blemon\b|\blime\b/.test(lowerDisplay)) return count * 35;
  if (/\bslice/.test(lowerDisplay)) return count * 38;
  if (/\bpita\b/.test(lowerDisplay)) return count * 70;
  if (/\bsmall.*tortilla\b/.test(lowerDisplay)) return count * 30;
  if (/\btortilla\b/.test(lowerDisplay)) return count * 45;
  if (/\bchapati\b/.test(lowerDisplay)) return count * 95;
  if (/\bflatbread\b/.test(lowerDisplay)) return count * 90;
  if (/\bbun\b|\bbuns\b/.test(lowerDisplay)) return count * 60;
  if (/\bplantain\b/.test(lowerDisplay)) return count * 180;
  if (/\bmaize\b|\bcob\b/.test(lowerDisplay)) return count * 150;
  if (/\bcan\b/.test(lowerDisplay)) return count * 240; // drained canned bean/chickpea solids
  if (/\bwhole broiler chicken\b|\bwhole chicken\b/.test(lowerDisplay)) return count * 1150; // edible meat+skin yield from 2kg bird
  if (/\bsukuma\b/.test(lowerDisplay)) return count * 250;
  if (/\bcabbage\b/.test(lowerDisplay)) return count * 900; // e.g. 0.5 head = 450g
  if (/\blettuce\b/.test(lowerDisplay)) return count * 500; // 0.5 head = 250g
  if (/\b(basil|dill|mint|parsley|rosemary|sprigs)\b/.test(lowerDisplay)) {
    return /\bsprig/.test(lowerDisplay) ? count * 4 : count * 20;
  }

  // Fallback to pack weight * qty_base
  const packGrams = parseCatalogPackGrams(catalogItem);
  if (packGrams && packGrams > 0) {
    return Math.round(qtyBase * packGrams * 10) / 10;
  }
  return 100;
}

export function calculateRecipeMacros(recipe, catalogMap, usdaNutritionMap) {
  const servings = Math.max(1, Number(recipe?.base_servings) || 2);
  let totalKcal = 0;
  let totalProtein = 0;
  let matchedIngredients = 0;

  for (const ing of recipe.ingredients || []) {
    const id = Number(ing.catalog_id);
    const usda = usdaNutritionMap.get(id);
    if (!usda) continue;
    const item = catalogMap.get(id);
    const grams = estimateIngredientGrams(ing, item);
    totalKcal += (grams / 100) * Number(usda.kcalPer100g || 0);
    totalProtein += (grams / 100) * Number(usda.proteinPer100g || 0);
    matchedIngredients++;
  }

  if (matchedIngredients === 0) {
    return {
      calories: recipe.calories,
      protein_g: recipe.protein_g,
      matchedIngredients: 0,
    };
  }

  return {
    calories: Math.max(80, Math.round(totalKcal / servings)),
    protein_g: Math.max(1, Math.round(totalProtein / servings)),
    matchedIngredients,
  };
}
