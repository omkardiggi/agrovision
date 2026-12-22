"""Builds canonical_taxonomy.json: one canonical id per (crop, condition), plus per-dataset aliases.

Run:  python taxonomy/build_taxonomy.py
Scientific names here are reference metadata. The application only *displays* a scientific name when the
disease has a source-backed entry in the knowledge base.
"""
import json
from pathlib import Path

# canonical_id: (condition name, agent scientific name, agent type)
D = {
 "apple": {"black_rot": ("Black rot", "Diplodia seriata", "fungus"), "mosaic": ("Apple mosaic", "Apple mosaic virus", "virus"),
           "cedar_rust": ("Cedar apple rust", "Gymnosporangium juniperi-virginianae", "fungus"), "scab": ("Apple scab", "Venturia inaequalis", "fungus")},
 "banana": {"panama_disease": ("Panama disease (Fusarium wilt)", "Fusarium oxysporum f. sp. cubense", "fungus")},
 "basil": {"downy_mildew": ("Downy mildew", "Peronospora belbahrii", "oomycete")},
 "bean": {"halo_blight": ("Halo blight", "Pseudomonas savastanoi pv. phaseolicola", "bacterium"), "mosaic": ("Bean mosaic", "Bean common mosaic virus", "virus"),
          "rust": ("Bean rust", "Uromyces appendiculatus", "fungus")},
 "blueberry": {"mummy_berry": ("Mummy berry", "Monilinia vaccinii-corymbosi", "fungus"), "rust": ("Blueberry rust", "Thekopsora minima", "fungus")},
 "broccoli": {"alternaria_leaf_spot": ("Alternaria leaf spot", "Alternaria brassicicola", "fungus"), "downy_mildew": ("Downy mildew", "Hyaloperonospora brassicae", "oomycete")},
 "cabbage": {"alternaria_leaf_spot": ("Alternaria leaf spot", "Alternaria brassicicola", "fungus")},
 "carrot": {"cavity_spot": ("Cavity spot", "Pythium violae", "oomycete")},
 "cauliflower": {"alternaria_leaf_spot": ("Alternaria leaf spot", "Alternaria brassicicola", "fungus")},
 "celery": {"anthracnose": ("Anthracnose (leaf curl)", "Colletotrichum acutatum species complex", "fungus"), "early_blight": ("Early blight", "Cercospora apii", "fungus")},
 "cherry": {"leaf_spot": ("Cherry leaf spot", "Blumeriella jaapii", "fungus"), "powdery_mildew": ("Powdery mildew", "Podosphaera clandestina", "fungus")},
 "citrus": {"canker": ("Citrus canker", "Xanthomonas citri subsp. citri", "bacterium"), "greening": ("Citrus greening (HLB)", "Candidatus Liberibacter asiaticus", "bacterium")},
 "coffee": {"leaf_rust": ("Coffee leaf rust", "Hemileia vastatrix", "fungus")},
 "corn": {"gray_leaf_spot": ("Gray leaf spot", "Cercospora zeae-maydis", "fungus"), "northern_leaf_blight": ("Northern corn leaf blight", "Exserohilum turcicum", "fungus"),
          "common_rust": ("Common rust", "Puccinia sorghi", "fungus"), "smut": ("Common smut", "Ustilago maydis", "fungus")},
 "cucumber": {"angular_leaf_spot": ("Angular leaf spot", "Pseudomonas syringae pv. lachrymans", "bacterium"), "bacterial_wilt": ("Bacterial wilt", "Erwinia tracheiphila", "bacterium"),
              "powdery_mildew": ("Powdery mildew", "Podosphaera xanthii", "fungus")},
 "eggplant": {"cercospora_leaf_spot": ("Cercospora leaf spot", "Cercospora melongenae", "fungus"), "phomopsis_blight": ("Phomopsis blight", "Diaporthe vexans", "fungus")},
 "garlic": {"leaf_blight": ("Leaf blight", "Stemphylium vesicarium", "fungus"), "rust": ("Garlic rust", "Puccinia allii", "fungus")},
 "ginger": {"leaf_spot": ("Leaf spot", "Phyllosticta zingiberi", "fungus"), "sheath_blight": ("Sheath blight", "Rhizoctonia solani", "fungus")},
 "grape": {"black_rot": ("Black rot", "Phyllosticta ampelicida", "fungus"), "downy_mildew": ("Downy mildew", "Plasmopara viticola", "oomycete"),
           "leaf_spot": ("Leaf spot (agent not specified by dataset)", None, "fungus"), "leafroll": ("Grapevine leafroll", "Grapevine leafroll-associated viruses", "virus")},
 "lettuce": {"downy_mildew": ("Downy mildew", "Bremia lactucae", "oomycete"), "mosaic": ("Lettuce mosaic", "Lettuce mosaic virus", "virus")},
 "maple": {"tar_spot": ("Tar spot", "Rhytisma acerinum", "fungus")},
 "peach": {"leaf_curl": ("Peach leaf curl", "Taphrina deformans", "fungus")},
 "plum": {"pocket_disease": ("Plum pocket", "Taphrina communis", "fungus")},
 "potato": {"early_blight": ("Early blight", "Alternaria solani", "fungus"), "late_blight": ("Late blight", "Phytophthora infestans", "oomycete")},
 "bell_pepper": {"bacterial_spot": ("Bacterial spot", "Xanthomonas spp.", "bacterium")},
 "raspberry": {}, "soybean": {},
 "rice": {"blast": ("Rice blast", "Magnaporthe oryzae", "fungus"), "sheath_blight": ("Sheath blight", "Rhizoctonia solani", "fungus")},
 "squash": {"powdery_mildew": ("Powdery mildew", "Podosphaera xanthii", "fungus")},
 "strawberry": {"anthracnose": ("Anthracnose", "Colletotrichum acutatum species complex", "fungus"), "leaf_scorch": ("Leaf scorch", "Diplocarpon earlianum", "fungus")},
 "tobacco": {"mosaic": ("Tobacco mosaic", "Tobacco mosaic virus", "virus")},
 "tomato": {"bacterial_spot": ("Bacterial spot", "Xanthomonas spp.", "bacterium"), "early_blight": ("Early blight", "Alternaria solani", "fungus"),
            "late_blight": ("Late blight", "Phytophthora infestans", "oomycete"), "leaf_mold": ("Leaf mold", "Passalora fulva", "fungus"),
            "septoria_leaf_spot": ("Septoria leaf spot", "Septoria lycopersici", "fungus"), "spider_mites": ("Two-spotted spider mite damage", "Tetranychus urticae", "mite"),
            "target_spot": ("Target spot", "Corynespora cassiicola", "fungus"), "yellow_leaf_curl": ("Tomato yellow leaf curl", "Tomato yellow leaf curl virus", "virus"),
            "mosaic": ("Tomato mosaic", "Tomato mosaic virus", "virus")},
 "wheat": {"head_scab": ("Fusarium head blight (scab)", "Fusarium graminearum", "fungus"), "leaf_rust": ("Leaf rust", "Puccinia triticina", "fungus")},
 "zucchini": {"yellow_mosaic": ("Zucchini yellow mosaic", "Zucchini yellow mosaic virus", "virus")},
}
HEALTHY = ["apple", "bell_pepper", "blueberry", "cherry", "peach", "potato", "raspberry", "soybean", "strawberry", "tomato", "grape"]

ALIASES = {
 "plantvillage": {
  "Pepper__bell___Bacterial_spot": "bell_pepper__bacterial_spot", "Pepper__bell___healthy": "bell_pepper__healthy",
  "Potato___Early_blight": "potato__early_blight", "Potato___Late_blight": "potato__late_blight", "Potato___healthy": "potato__healthy",
  "Tomato_Bacterial_spot": "tomato__bacterial_spot", "Tomato_Early_blight": "tomato__early_blight", "Tomato_Late_blight": "tomato__late_blight",
  "Tomato_Leaf_Mold": "tomato__leaf_mold", "Tomato_Septoria_leaf_spot": "tomato__septoria_leaf_spot",
  "Tomato_Spider_mites_Two_spotted_spider_mite": "tomato__spider_mites", "Tomato__Target_Spot": "tomato__target_spot",
  "Tomato__Tomato_YellowLeaf__Curl_Virus": "tomato__yellow_leaf_curl", "Tomato__Tomato_mosaic_virus": "tomato__mosaic", "Tomato_healthy": "tomato__healthy"},
 "plantdoc": {
  "Apple Scab Leaf": "apple__scab", "Apple leaf": "apple__healthy", "Apple rust leaf": "apple__cedar_rust",
  "Bell_pepper leaf spot": "bell_pepper__bacterial_spot", "Bell_pepper leaf": "bell_pepper__healthy", "Blueberry leaf": "blueberry__healthy",
  "Cherry leaf": "cherry__healthy", "Corn Gray leaf spot": "corn__gray_leaf_spot", "Corn leaf blight": "corn__northern_leaf_blight",
  "Corn rust leaf": "corn__common_rust", "Peach leaf": "peach__healthy", "Potato leaf early blight": "potato__early_blight",
  "Potato leaf late blight": "potato__late_blight", "Potato leaf": "potato__healthy", "Raspberry leaf": "raspberry__healthy",
  "Soyabean leaf": "soybean__healthy", "Soybean leaf": "soybean__healthy", "Squash Powdery mildew leaf": "squash__powdery_mildew",
  "Strawberry leaf": "strawberry__healthy", "Tomato Early blight leaf": "tomato__early_blight", "Tomato Septoria leaf spot": "tomato__septoria_leaf_spot",
  "Tomato leaf bacterial spot": "tomato__bacterial_spot", "Tomato leaf late blight": "tomato__late_blight", "Tomato leaf mosaic virus": "tomato__mosaic",
  "Tomato leaf yellow virus": "tomato__yellow_leaf_curl", "Tomato leaf": "tomato__healthy", "Tomato mold leaf": "tomato__leaf_mold",
  "Tomato two spotted spider mites leaf": "tomato__spider_mites", "grape leaf black rot": "grape__black_rot", "grape leaf": "grape__healthy"},
 "plantseg": {
  "apple black rot": "apple__black_rot", "apple mosaic virus": "apple__mosaic", "apple rust": "apple__cedar_rust", "apple scab": "apple__scab",
  "banana panama disease": "banana__panama_disease", "basil downy mildew": "basil__downy_mildew", "bean halo blight": "bean__halo_blight",
  "bean mosaic virus": "bean__mosaic", "bean rust": "bean__rust", "blueberry mummy berry": "blueberry__mummy_berry", "blueberry rust": "blueberry__rust",
  "broccoli alternaria leaf spot": "broccoli__alternaria_leaf_spot", "broccoli downy mildew": "broccoli__downy_mildew",
  "cabbage alternaria leaf spot": "cabbage__alternaria_leaf_spot", "carrot cavity spot": "carrot__cavity_spot",
  "cauliflower alternaria leaf spot": "cauliflower__alternaria_leaf_spot", "celery anthracnose": "celery__anthracnose", "celery early blight": "celery__early_blight",
  "cherry leaf spot": "cherry__leaf_spot", "cherry powdery mildew": "cherry__powdery_mildew", "citrus canker": "citrus__canker",
  "citrus greening disease": "citrus__greening", "coffee leaf rust": "coffee__leaf_rust", "corn gray leaf spot": "corn__gray_leaf_spot",
  "corn northern leaf blight": "corn__northern_leaf_blight", "corn rust": "corn__common_rust", "corn smut": "corn__smut",
  "cucumber angular leaf spot": "cucumber__angular_leaf_spot", "cucumber bacterial wilt": "cucumber__bacterial_wilt", "cucumber powdery mildew": "cucumber__powdery_mildew",
  "eggplant cercospora leaf spot": "eggplant__cercospora_leaf_spot", "eggplant phomopsis": "eggplant__phomopsis_blight", "garlic leaf blight": "garlic__leaf_blight",
  "garlic rust": "garlic__rust", "ginger leaf spot": "ginger__leaf_spot", "ginger sheath blight": "ginger__sheath_blight", "grape black rot": "grape__black_rot",
  "grape downy mildew": "grape__downy_mildew", "grape leaf spot": "grape__leaf_spot", "grapevine leafroll disease": "grape__leafroll",
  "lettuce downy mildew": "lettuce__downy_mildew", "lettuce mosaic virus": "lettuce__mosaic", "maple tar spot": "maple__tar_spot", "peach leaf curl": "peach__leaf_curl",
  "plum pocket disease": "plum__pocket_disease", "potato early blight": "potato__early_blight", "potato late blight": "potato__late_blight", "rice blast": "rice__blast",
  "rice sheath blight": "rice__sheath_blight", "squash powdery mildew": "squash__powdery_mildew", "strawberry anthracnose": "strawberry__anthracnose",
  "strawberry leaf scorch": "strawberry__leaf_scorch", "tobacco mosaic virus": "tobacco__mosaic", "tomato bacterial leaf spot": "tomato__bacterial_spot",
  "tomato early blight": "tomato__early_blight", "tomato late blight": "tomato__late_blight", "tomato leaf mold": "tomato__leaf_mold",
  "tomato mosaic virus": "tomato__mosaic", "tomato septoria leaf spot": "tomato__septoria_leaf_spot", "tomato yellow leaf curl virus": "tomato__yellow_leaf_curl",
  "wheat head scab": "wheat__head_scab", "wheat leaf rust": "wheat__leaf_rust", "zucchini yellow mosaic": "zucchini__yellow_mosaic",
  "zucchini yellow mosaic virus": "zucchini__yellow_mosaic"},
}

NOTES = [
 "PlantDoc 'Soyabean leaf' and 'Soybean leaf' are a spelling variant of one class and are merged.",
 "PlantSeg 'zucchini yellow mosaic' and 'zucchini yellow mosaic virus' describe the same disease and are merged.",
 "PlantDoc plain '<crop> leaf' classes are the dataset's healthy classes.",
 "Same-named diseases on different crops (e.g. tomato vs potato early blight) keep separate canonical ids.",
 "PlantDoc/PlantSeg 'corn rust' does not separate common from southern rust; it is mapped to common rust and may contain both.",
]


def build():
    classes = {}
    for crop, ds in D.items():
        for key, (name, agent, kind) in ds.items():
            classes[f"{crop}__{key}"] = dict(crop=crop, disease=key, display_name=name, agent=agent, agent_type=kind, healthy=False)
    for crop in HEALTHY:
        classes[f"{crop}__healthy"] = dict(crop=crop, disease="healthy", display_name="Healthy", agent=None, agent_type=None, healthy=True)
    for ds, m in ALIASES.items():
        for raw, cid in m.items():
            assert cid in classes, (ds, raw, cid)
    used = {c for m in ALIASES.values() for c in m.values()}
    assert used == set(classes), set(classes) - used
    return dict(version="1.0.0", classes=dict(sorted(classes.items())), aliases=ALIASES, notes=NOTES)


if __name__ == "__main__":
    out = Path(__file__).with_name("canonical_taxonomy.json")
    t = build()
    out.write_text(json.dumps(t, indent=1, ensure_ascii=False), encoding="utf-8")
    print(out, len(t["classes"]), "canonical classes;", sum(c["healthy"] for c in t["classes"].values()), "healthy")
