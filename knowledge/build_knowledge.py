"""Builds knowledge/diseases.json. Every entry names the pages it was written from.

`check` per source:
  read           the page itself was opened and read on the review date
  index_extract  only an extract shown by a search engine was read, because the site refuses automated access. Confirm by hand.
Run:  python knowledge/build_knowledge.py
"""
import json
from pathlib import Path

REVIEWED = "2026-12-22"
REGION = "General disease biology from US and UK extension services. Management must be adapted to local conditions."
NCSU, CORN, CPN, UCIPM = "NC State Extension", "Cornell Vegetables", "Crop Protection Network", "UC Statewide IPM Program"


def src(publisher, title, url, check="read"):
    return dict(publisher=publisher, title=title, url=url, check=check)


EB = src(NCSU, "Early Blight of Tomato", "https://content.ces.ncsu.edu/early-blight-of-tomato")
EB_T = src("University of Minnesota Extension", "Early blight in tomato and potato", "https://extension.umn.edu/disease-management/early-blight-tomato-and-potato", "index_extract")
EB_W = src("West Virginia University Extension", "Early Blight of Tomatoes", "https://extension.wvu.edu/lawn-gardening-pests/plant-disease/fruit-vegetable-diseases/early-blight-of-tomatoes", "index_extract")
LB = src(NCSU, "Tomato Late Blight", "https://content.ces.ncsu.edu/tomato-late-blight")
LB_C = src(CORN, "Late Blight", "https://www.vegetables.cornell.edu/crops/potatoes/late-blight/")
HUT = src("AHDB", "Hutton Criteria: warning system for potato late blight in Great Britain", "https://archive.ahdb.org.uk/development-and-implementation-of-a-new-national-warning-system-for-potato-late-blight-in-great-britain-hutton-criteria")
BS = src(NCSU, "Bacterial Spot of Pepper and Tomato", "https://content.ces.ncsu.edu/bacterial-spot-of-pepper-and-tomato")
TNAU_WF = src("Tamil Nadu Agricultural University", "Tomato whitefly, Bemisia tabaci", "https://agritech.tnau.ac.in/crop_protection/tomato/tomato_4.html")

HUTTON = dict(type="two_day_period", min_temp=10, min_humid_hours=6, source_url=HUT["url"], text="Two days in a row with a minimum of at least 10 °C and at least 6 hours of relative humidity at or above 90% (Hutton Criteria). Developed for potato in Great Britain.")
EARLY = dict(type="conditions", temp_low=15, temp_high=27, min_humid_hours=5, source_url=EB_W["url"], text="Daily mean of 15 to 27 °C with at least 5 hours of relative humidity at or above 90%, used in place of leaf wetness.")
BACT = dict(type="conditions", temp_low=24, temp_high=30, min_rain_mm=1, source_url=BS["url"], text="Daily mean of 24 to 30 °C on a day with rain. Counting 1 mm or more as a rainy day is a convention of this application.")

EARLY_CULTURE = ["Keep plants vigorous with adequate fertiliser", "Remove volunteer plants and weeds that can carry the fungus", "Rotate away from tomato and related crops"]

E = {
 "tomato__early_blight": dict(scientific_name="Alternaria linariae", pathogen_type="fungus", symptoms=["Dark brown spots with concentric rings, larger than Septoria spots", "Usually starts on the lower leaves and moves up the plant"],
   transmission="Spores spread by wind, air currents and water splash. The fungus survives on crop debris in soil and on volunteer tomato plants.", environment="Moderate to warm temperatures with wet leaves or very humid air.",
   cultural=EARLY_CULTURE, organic=["Cultural measures are the main means of control for organic growers"], prevention=["Trellis plants to improve air flow", "Mulch to stop soil splashing onto leaves", "Prune the lowest leaves as the plant grows", "Choose more tolerant varieties; none is fully resistant"],
   weather_rule=EARLY, sources=[EB, EB_T, EB_W]),
 "potato__early_blight": dict(scientific_name="Alternaria solani", pathogen_type="fungus", symptoms=["Dark spots with target-like concentric rings, mostly on lower leaves"],
   transmission="Spores need free water or very humid air to germinate.", environment="Moderate to warm temperatures with wet leaves or very humid air.",
   cultural=["Rotate with crops outside the potato and tomato family"], organic=[], prevention=["Remove infected lower leaves and debris", "Keep foliage dry: water at the base and early in the day"], weather_rule=EARLY, sources=[EB_T, EB_W]),
 "tomato__late_blight": dict(scientific_name="Phytophthora infestans", pathogen_type="oomycete", symptoms=["Irregular, water-soaked spots, often with a lighter halo, typically on young upper leaves", "Leaves turn brown, shrivel and die", "White cottony growth under the leaf in humid weather", "Firm, greasy, chocolate-brown rot on fruit"],
   transmission="Spreads by irrigation, equipment, wind and rain, and can be blown to fields several kilometres away.", environment="Cool, wet and humid weather.",
   cultural=["Remove infected plants, infected fruit, volunteers and weeds", "Rotate away from potato, tomato and related crops for three years"], organic=["Choose a resistant variety, or plant susceptible ones early in the season"], prevention=["Plant early to escape high disease pressure", "Do not let water stay on leaves for long", "Inspect plants often"],
   weather_rule=HUTTON, sources=[LB, LB_C, HUT]),
 "potato__late_blight": dict(scientific_name="Phytophthora infestans", pathogen_type="oomycete", symptoms=["Dark lesions surrounded by white fuzz in humid conditions", "Dry, dark lesions in dry conditions", "Infected tubers"],
   transmission="Comes from infected tubers, plant debris, volunteer plants and compost piles. Its spores travel several miles through the air.", environment="Cool, wet and humid weather.",
   cultural=["Rotate away from potato, tomato and related crops for three years", "Dispose of infected tubers properly, by burying them if possible"], organic=["Plant resistant varieties where available"], prevention=["Use healthy seed tubers", "Remove volunteer plants"], weather_rule=HUTTON, sources=[LB_C, HUT]),
 "tomato__septoria_leaf_spot": dict(scientific_name="Septoria lycopersici", pathogen_type="fungus", symptoms=["Many small round spots, smaller than early blight spots and without rings"],
   transmission="Spores spread by rain splash, and by workers, equipment or insects moving through wet foliage. Survives on tomato debris and related weeds such as horsenettle.", environment="High humidity, abundant rain and moderate to warm temperatures.",
   cultural=["Rotate away from tomato for two or more years", "Control related weeds", "Remove crop debris from planting areas"], organic=[], prevention=["Stake plants and shorten the time leaves stay wet", "Mulch to prevent splash from soil", "Remove affected lower leaves early"], weather_rule=None,
   sources=[src(NCSU, "Septoria Leaf Spot of Tomato", "https://content.ces.ncsu.edu/septoria-leaf-spot-of-tomato")]),
 "tomato__bacterial_spot": dict(scientific_name="Xanthomonas spp. (four species)", pathogen_type="bacterium", symptoms=["Round, water-soaked leaf spots, sometimes with a faint yellow halo", "Fruit spots and leaf drop, which expose fruit to sunscald"],
   transmission="Comes from infected seed, transplants, volunteer plants and crop debris.", environment="24 to 30 °C with frequent rain and high humidity.", cultural=["Remove volunteer tomato and pepper plants and crop debris"], organic=[],
   prevention=["Use certified pathogen-free seed and disease-free transplants; this is the most effective measure"], weather_rule=BACT, sources=[BS]),
 "bell_pepper__bacterial_spot": dict(scientific_name="Xanthomonas spp. (mainly X. euvesicatoria on pepper)", pathogen_type="bacterium", symptoms=["Water-soaked leaf spots", "Leaf drop, which exposes fruit to sunscald"],
   transmission="Comes from infected seed, transplants, volunteer plants and crop debris.", environment="24 to 30 °C with frequent rain and high humidity.", cultural=["Remove volunteer tomato and pepper plants and crop debris"], organic=[],
   prevention=["Use certified pathogen-free seed and disease-free transplants; this is the most effective measure"], weather_rule=BACT, sources=[BS]),
 "tomato__leaf_mold": dict(scientific_name="Passalora fulva", pathogen_type="fungus", symptoms=["Light green spots on leaves", "Olive-green spore growth, after which the spots die"], transmission="Spreads by wind and water splash. Survives on plant debris.", environment="Humid air above 85%, common in tunnels and greenhouses.",
   cultural=["Rotate crops and move tunnels regularly", "Remove diseased plants and those around them in greenhouses"], organic=["Plant resistant varieties"], prevention=["Improve ventilation and avoid condensation in tunnels"],
   weather_rule=dict(type="conditions", temp_low=4, temp_high=34, min_mean_humidity=85, source_url="https://www.vegetables.cornell.edu/pest-management/disease-factsheets/tomato-leaf-mold/", text="Mean relative humidity above 85% at 4 to 34 °C. Outdoor weather does not describe conditions inside a tunnel."),
   sources=[src(CORN, "Tomato Leaf Mold", "https://www.vegetables.cornell.edu/pest-management/disease-factsheets/tomato-leaf-mold/")]),
 "tomato__target_spot": dict(scientific_name="Corynespora cassiicola", pathogen_type="fungus", symptoms=["Spots on leaves; laboratory confirmation is advisable because they resemble other leaf spots"], transmission="Spores need continuous leaf wetness to germinate and infect.", environment="28 to 32 °C with high humidity and long leaf wetness.",
   cultural=[], organic=[], prevention=["Keep leaves dry for as much of the day as possible"], weather_rule=None, sources=[src("University of Florida IFAS", "Target Spot of Tomato in Florida (PP351)", "https://edis.ifas.ufl.edu/pp351", "index_extract")]),
 "tomato__mosaic": dict(scientific_name="Tomato mosaic virus (related tobamoviruses look the same)", pathogen_type="virus", symptoms=["Leaves with blotchy light and dark areas", "Yellow streaks or spots, and malformed leaves", "Uneven ripening of fruit"],
   transmission="Highly contagious through hands, tools, grafts, sap, seed and transplants. Survives in plant debris for up to two years in dry soil.", environment="Temperatures around 24 °C favour the disease.",
   cultural=["Remove infected plant debris"], organic=[], prevention=["Use clean seed and resistant varieties", "Wash hands and clean tools between plants"], weather_rule=None, sources=[src(NCSU, "Tobamoviruses that affect tomato (TMV, ToMV, ToBRFV)", "https://content.ces.ncsu.edu/tobamoviruses-that-affect-tomato-tmv-tomv-tobrfv")]),
 "tomato__yellow_leaf_curl": dict(scientific_name="Tomato leaf curl viruses, carried by Bemisia tabaci", pathogen_type="virus", symptoms=["Yellowing and curling of leaves"], transmission="Carried from plant to plant by the whitefly Bemisia tabaci.", environment="Linked to whitefly numbers rather than directly to weather.",
   cultural=["Uproot and destroy diseased leaf curl plants", "Remove the weed host Abutilon indicum", "Use nitrogen and irrigation with care"], organic=["Install 12 yellow sticky traps per hectare to attract adult whiteflies"], prevention=["Check the undersides of leaves for whiteflies"], weather_rule=None, sources=[TNAU_WF]),
 "tomato__spider_mites": dict(scientific_name="Tetranychus urticae", pathogen_type="mite", symptoms=["Fine light dots on leaves", "Fine webbing", "Heavily infested leaves turn yellow and drop"], transmission="Mites, not a disease. Outbreaks often follow sprays that kill their natural enemies.", environment="Worst in hot, dusty conditions and on water-stressed plants.",
   cultural=["Water plants enough to avoid drought stress", "Keep dust down with mulch or ground cover"], organic=["Spray the undersides of leaves with water", "Protect natural enemies", "Insecticidal soap or oil, but never on water-stressed plants or above 32 °C"], prevention=["Avoid pyrethroid and organophosphate sprays, which can cause mite outbreaks"], weather_rule=None,
   sources=[src(UCIPM, "Spider Mites (Pest Note 7405)", "https://ipm.ucanr.edu/PMG/PESTNOTES/pn7405.html")]),
 "corn__gray_leaf_spot": dict(scientific_name="Cercospora zeae-maydis", pathogen_type="fungus", symptoms=["Spots first appear on the lower leaves and may move up"], transmission="Survives on corn debris. Its spores are carried by wind to the lower leaves.", environment="21 to 32 °C, humidity of 90% or more and at least 12 hours of leaf wetness.",
   cultural=["Rotate with any other crop; three years works better than two", "Till debris deep into the soil where erosion allows"], organic=["Choose partially resistant hybrids"], prevention=["Avoid susceptible hybrids in low-lying, humid fields"],
   weather_rule=dict(type="conditions", temp_low=21, temp_high=32, min_humid_hours=12, source_url="https://content.ces.ncsu.edu/gray-leaf-spot-in-corn", text="21 to 32 °C with at least 12 hours of relative humidity at or above 90%."),
   sources=[src(NCSU, "Gray Leaf Spot in Corn", "https://content.ces.ncsu.edu/gray-leaf-spot-in-corn")]),
 "corn__northern_leaf_blight": dict(scientific_name="Exserohilum turcicum (Setosphaeria turcica)", pathogen_type="fungus", symptoms=["Long lesions on leaves; smaller and paler on resistant hybrids"], transmission="Survives in corn residue. Spores spread by wind and splashing water.", environment="18 to 27 °C with more than 6 hours of leaf wetness.",
   cultural=["Rotate away from corn for at least three years", "Reduce surface residue by tillage"], organic=["Grow resistant hybrids"], prevention=["Choose resistant hybrids where the disease is common"],
   weather_rule=dict(type="conditions", temp_low=18, temp_high=27, min_humid_hours=7, source_url="https://cropprotectionnetwork.org/encyclopedia/northern-corn-leaf-blight-of-corn", text="18 to 27 °C with more than 6 hours of relative humidity at or above 90%, used in place of leaf wetness."),
   sources=[src(CPN, "Northern Corn Leaf Blight of Corn", "https://cropprotectionnetwork.org/encyclopedia/northern-corn-leaf-blight-of-corn"), src(CORN, "Northern Corn Leaf Blight of Sweet Corn", "https://www.vegetables.cornell.edu/pest-management/disease-factsheets/northern-corn-leaf-blight-of-sweet-corn/")]),
 "corn__common_rust": dict(scientific_name="Puccinia sorghi", pathogen_type="fungus", symptoms=["Rust pustules on leaves"], transmission="The sources read do not describe its spread in detail.", environment="High humidity, nights of 18 to 21 °C and moderate days.", cultural=[], organic=["Grow resistant hybrids"], prevention=["Choose resistant hybrids"],
   weather_rule=dict(type="conditions", temp_low=16, temp_high=25, min_humid_hours=6, source_url="https://content.ces.ncsu.edu/corn-rusts-common-and-southern-rust", text="16 to 25 °C with at least 6 hours of relative humidity at or above 90%, used in place of dew."),
   sources=[src(CPN, "Common Rust of Corn", "https://cropprotectionnetwork.org/encyclopedia/common-rust-of-corn"), src(NCSU, "Corn Rusts: Common and Southern Rust", "https://content.ces.ncsu.edu/corn-rusts-common-and-southern-rust", "index_extract")]),
 "apple__scab": dict(scientific_name="Venturia inaequalis", pathogen_type="fungus", symptoms=["Scab lesions on leaves and fruit"], transmission="Survives the winter in fallen infected leaves. Spores are splashed by rain and blown by wind.", environment="Wet leaves: 6 hours are enough at 16 to 24 °C, 28 hours at 4 °C.",
   cultural=["Reduce fallen infected leaves, where the fungus survives"], organic=[], prevention=["Follow infection periods with the Revised Mills Table"],
   weather_rule=dict(type="wetness_table", table=[[6, 18], [7, 15], [8, 13], [9, 12], [10, 11], [11, 9], [12, 8], [14, 7], [16, 6], [25, 8], [26, 11], [27, 99]], source_url="https://extension.psu.edu/tree-fruit-disease-an-apple-scab-review", text="Revised Mills Table: hours of wetness needed at each temperature. Wetness is counted as relative humidity at or above 90%."),
   sources=[src("Penn State Extension", "Tree Fruit Disease: An Apple Scab Review", "https://extension.psu.edu/tree-fruit-disease-an-apple-scab-review")]),
 "apple__cedar_rust": dict(scientific_name="Gymnosporangium juniperi-virginianae", pathogen_type="fungus", symptoms=["Rust spots on leaves and fruit"], transmission="Needs two hosts. It survives the winter in galls on cedar or juniper and infects apple from there.", environment="Spores form between 8 and 25 °C in wet weather.",
   cultural=[], organic=["Plant resistant varieties such as Red Delicious, McIntosh or Liberty"], prevention=["Avoid very susceptible varieties such as Golden Delicious near junipers"],
   weather_rule=dict(type="conditions", temp_low=11, temp_high=25, min_humid_hours=4, source_url="https://extension.psu.edu/pome-fruit-disease-rust", text="11 to 25 °C with at least 4 hours of relative humidity at or above 90%. Matters only when junipers grow nearby."),
   sources=[src(NCSU, "Cedar Apple Rust", "https://content.ces.ncsu.edu/cedar-apple-rusts"), src("Penn State Extension", "Pome Fruit Disease: Rust", "https://extension.psu.edu/pome-fruit-disease-rust", "index_extract")]),
 "squash__powdery_mildew": dict(scientific_name="Podosphaera xanthii", pathogen_type="fungus", symptoms=["White, powdery growth on leaves"], transmission="Spreads by airborne spores. Infection does not need wet leaves.", environment="20 to 27 °C. Infection is possible at 50% humidity; rain is unfavourable.",
   cultural=["Combine resistant varieties with other measures, because the fungus adapts to each one"], organic=["Grow resistant varieties"], prevention=["Inspect older leaves regularly; Cornell acts at one affected leaf in 50"],
   weather_rule=dict(type="conditions", temp_low=20, temp_high=27, min_mean_humidity=50, max_rain_mm=1, source_url="https://www.vegetables.cornell.edu/pest-management/disease-factsheets/cucurbit-powdery-mildew/", text="20 to 27 °C, mean relative humidity of at least 50%, and no notable rain."),
   sources=[src(CORN, "Cucurbit Powdery Mildew", "https://www.vegetables.cornell.edu/pest-management/disease-factsheets/cucurbit-powdery-mildew/")]),
 "grape__black_rot": dict(scientific_name="Guignardia bidwellii", pathogen_type="fungus", symptoms=["Leaf spots and rotting berries"], transmission="Infected plant material in the vineyard is the source of new infections.", environment="Warm and humid weather.",
   cultural=["Remove infected material; sanitation is important in limiting the fungus"], organic=[], prevention=["Choose a sunny site with good air movement", "Protect berries until they become resistant, four to six weeks after bloom"], weather_rule=None, sources=[src("Ohio State University Extension", "Grape Black Rot (PLPATH-FRU-24)", "https://ohioline.osu.edu/factsheet/plpath-fru-24")]),
}

CIB_URL = "https://ppqs.gov.in/divisions/cib-rc/major-uses-of-pesticides"
CIB_LIST = "List of Major Uses of Pesticides (Fungicides; Insecticides), Central Insecticides Board & Registration Committee, as on 30.09.2026"
CHEMICAL_TEXT = ("Only sprays approved in India by the Central Insecticides Board are shown (list as on 30 September 2026). "
                 "Read the label before use, spray only the dose shown, and ask your Krishi Vigyan Kendra or agriculture officer if unsure.")


def spray(product, amount, water_l, per_litre, unit, wait=None, basis="ha"):
    """One approved use, copied from the CIB&RC list. amount is the product per hectare (basis "ha") or per tree ("tree") as printed,
    or its strength in the spray ("conc"); per_litre is amount divided by the water volume. wait_days is the waiting period before harvest; None where the list gives none."""
    return dict(product=product, basis=basis, amount=amount, water_l=water_l, per_litre=per_litre, unit=unit, wait_days=wait)


MANCOZEB_WP = spray("Mancozeb 75% WP", "1.5-2 kg", "750", "2-2.7", "g")
COC = spray("Copper oxychloride 50% WP", "2.5 kg", "750-1000", "2.5-3.3", "g")
AZOXY = spray("Azoxystrobin 23% SC", "500 ml", "500", "1", "ml", "3")
KRESOXIM = spray("Kresoxim-methyl 44.3% SC", "500 ml", "500", "1", "ml", "25")
SPIROMESIFEN = spray("Spiromesifen 22.9% SC", "625 ml", "500", "1.25", "ml", "3")
# note: approved = named for this disease; leaf_spot = approved for tomato "leaf spot" in general; none = nothing named for it;
# virus = no spray cures it; vector = the sprays kill the whitefly that carries it; antibiotic = only an antibiotic is listed; chilli = approved on chilli
SPRAYS = {
 "tomato__early_blight": ("approved", [spray("Mancozeb 75% WG", "1000 g", "500", "2", "g", "5-6"), COC, AZOXY]),
 "potato__early_blight": ("approved", [MANCOZEB_WP, spray("Chlorothalonil 75% WP", "875-1250 g", "600-800", "1.1-2.1", "g", "14"), COC, KRESOXIM]),
 "tomato__late_blight": ("approved", [MANCOZEB_WP, spray("Cymoxanil 8% + Mancozeb 64% WP", "1500 g", "500-750", "2-3", "g", "10"), COC, spray("Cyazofamid 34.5% SC", "200 ml", "500", "0.4", "ml", "3-5")]),
 "potato__late_blight": ("approved", [MANCOZEB_WP, spray("Cymoxanil 8% + Mancozeb 64% WP", "1500 g", "500-750", "2-3", "g"), spray("Dimethomorph 50% WP", "1000 g", "750", "1.3", "g", "16"), COC]),
 "tomato__septoria_leaf_spot": ("approved", [spray("Azoxystrobin 25% + Boscalid 35% WG", "500 g", "500", "1", "g"), COC, MANCOZEB_WP]),
 "tomato__target_spot": ("leaf_spot", [COC, MANCOZEB_WP]),
 "tomato__leaf_mold": ("none", []),
 "tomato__bacterial_spot": ("antibiotic", []),
 "bell_pepper__bacterial_spot": ("chilli", [spray("Kasugamycin 3% SL", "1000-1500 ml", "375-500", "2-4", "ml", "5")]),
 "tomato__mosaic": ("virus", []),
 "tomato__yellow_leaf_curl": ("vector", [spray("Cyantraniliprole 10.26% OD", "900 ml", "500", "1.8", "ml", "3"), SPIROMESIFEN]),
 "tomato__spider_mites": ("approved", [SPIROMESIFEN, spray("Fenazaquin 18.3% SC", "625 ml", "500", "1.25", "ml", "7")]),
 "corn__gray_leaf_spot": ("none", []),
 "corn__northern_leaf_blight": ("approved", [KRESOXIM, spray("Hexaconazole 4% + Zineb 68% WP", "1250 g", "500", "2.5", "g", "43"), MANCOZEB_WP]),
 "corn__common_rust": ("approved", [KRESOXIM]),
 "apple__scab": ("approved", [spray("Mancozeb 75% WG", "25-30 g", "10", "2.5-3", "g", "40", "tree"), spray("Myclobutanil 10% WP", "0.04%", None, "0.4", "g", "21", "conc"),
                              spray("Hexaconazole 5% EC", "0.05%", None, "0.5", "ml", "30", "conc"), spray("Dodine 65% WP", "0.075%", None, "0.75", "g", "21", "conc")]),
 "apple__cedar_rust": ("none", []),
 "squash__powdery_mildew": ("cucurbit", [spray("Carbendazim 50% WP", "300 g", "600", "0.5", "g"), spray("Metiram 70% WG", "1250-1500 g", "500", "2.5-3", "g", "3"), spray("Tetraconazole 3.8% EW", "1000 ml", "500", "2", "ml", "12")]),
 "grape__black_rot": ("none", []),
}
# Feeding advice from the listed sources; diseases without one get the general soil-test advice on the page.
TNAU_ORG = src("Tamil Nadu Agricultural University", "Organic farming: tomato disease management", "https://agritech.tnau.ac.in/org_farm/orgfarm_tomato_diseases.html", "index_extract")
EXTRA_ORGANIC = {"tomato__late_blight": ["Spray asafoetida (hing) solution, 10 g per litre of water"]}
EXTRA_SOURCES = {"tomato__late_blight": [TNAU_ORG]}


def build() -> dict:
    tax = json.loads((Path(__file__).parents[1] / "taxonomy" / "canonical_taxonomy.json").read_text(encoding="utf-8"))["classes"]
    out = []
    for k, e in E.items():
        assert k in tax and e["sources"] and k in SPRAYS, k
        assert e["weather_rule"] is None or e["weather_rule"]["source_url"] in {s["url"] for s in e["sources"]}, f"{k}: the weather rule needs a listed source"
        e = dict(e, organic=e["organic"] + EXTRA_ORGANIC.get(k, []), sources=e["sources"] + EXTRA_SOURCES.get(k, []))
        note, sprays = SPRAYS[k]
        chemical = dict(shown=bool(sprays), note=note, sprays=sprays, text=CHEMICAL_TEXT, list=CIB_LIST, reference_url=CIB_URL)
        out.append(dict(id=k, crop=tax[k]["crop"], disease_name=tax[k]["display_name"], **e, chemical=chemical, region=REGION, reviewed_on=REVIEWED))
    return dict(reviewed_on=REVIEWED, entries=out)


if __name__ == "__main__":
    d = build()
    Path(__file__).with_name("diseases.json").write_text(json.dumps(d, indent=1, ensure_ascii=False), encoding="utf-8")
    print(len(d["entries"]), "entries,", sum(e["weather_rule"] is not None for e in d["entries"]), "with a weather rule")
