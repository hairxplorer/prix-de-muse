#!/usr/bin/env python3
"""Parse une page catégorie/modèle Rebuy (docs embarqués) et fusionne
dans data/rebuy-rachats.json/.csv + état. Usage:
  rebuy-categorie.py <html> <url_categorie>
Sortie: une ligne JSON de stats. Ne marque comme faites que la page
catégorie lue et les fiches inventaire dont l'id figure dans les docs.
"""
import json, re, sys, os, time
from datetime import datetime, timezone

BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')
def load(name, default):
    try:
        with open(os.path.join(BASE, name), encoding='utf-8') as f: return json.load(f)
    except Exception: return default
def save(name, value):
    tmp = os.path.join(BASE, name + '.tmp')
    with open(tmp, 'w', encoding='utf-8') as f: json.dump(value, f, ensure_ascii=False, indent=1)
    os.replace(tmp, os.path.join(BASE, name))

def extraire_docs(html):
    i = html.find('"docs":[')
    if i < 0: return None, []
    start = html.find('[', i)
    docs, _ = json.JSONDecoder().raw_decode(html[start:])
    m = re.search(r'"numFound":(\d+)', html[max(0,i-200):i+50])
    return (int(m.group(1)) if m else None), docs

def main():
    html_path, cat_url = sys.argv[1], sys.argv[2]
    html = open(html_path, encoding='utf-8', errors='ignore').read()
    num_found, docs = extraire_docs(html)
    urls = load('rebuy-urls.json', [])
    etat = load('rebuy-fullscan-etat.json', {'faites':{},'echecs':{},'bloqueJusqua':0,'backoffMs':1800000,'anomaliesVues':{}})
    catalogue = load('rebuy-rachats.json', [])
    cats_lues = load('rebuy-categories-lues.json', {})
    par_url = {}
    for l in catalogue: par_url.setdefault(l['url'], []).append(l)
    id_vers_url = {}
    for u in urls:
        m = re.search(r'_(\d+)$', u)
        if m: id_vers_url[m.group(1)] = u
    lu_le = datetime.now(timezone.utc).isoformat().replace('+00:00','Z')
    nouvelles = maj = matched = 0
    anomalies = []
    for d in docs:
        if not isinstance(d, dict) or not d.get('id'): continue
        if d.get('purchase_stop') or d.get('allowed_purchase') is False: continue
        slug = d.get('product_sanitized_name') or re.sub(r'[^a-z0-9]+','-', (d.get('name') or '').lower()).strip('-')
        url = id_vers_url.get(str(d['id'])) or f"https://www.rebuy.fr/vendre/{slug}_{d['id']}"
        if str(d['id']) in id_vers_url: matched += 1
        prix = {}
        vente = None
        for v in d.get('variants') or []:
            lab = v.get('label')
            if lab in ('A1','A2','A3','A4') and v.get('purchasePrice'):
                prix[lab] = round(v['purchasePrice']/100, 2)
            if lab == 'A1' and v.get('price'): vente = round(v['price']/100, 2)
        if not prix:
            for lab, key in [('A1','purchase_a1_price'),('A2','purchase_a2_price'),('A3','purchase_a3_price'),('A4','purchase_a4_price')]:
                if d.get(key): prix[lab] = round(d[key]/100, 2)
            if d.get('sale_a1_price'): vente = round(d['sale_a1_price']/100, 2)
        if not prix: continue
        autres = {}
        if d.get('purchase_a0_price'): autres['A0'] = round(d['purchase_a0_price']/100, 2)
        ligne = {
            'titre': d.get('name') or slug.replace('-',' '),
            'categorie': d.get('category_sanitized_name') or cat_url.rstrip('/').split('/')[-2],
            'variante': ' | '.join(str(a) for a in (d.get('attributes') or [])) or 'standard',
            'vente': vente,
            'correct': prix.get('A4'), 'bon': prix.get('A3'),
            'tresBon': prix.get('A2'), 'commeNeuf': prix.get('A1'),
            'autresPrix': autres, 'sourcePrix': 'purchasePrice-categorie',
            'url': url, 'luLe': lu_le,
        }
        if url in par_url: maj += 1
        else: nouvelles += 1
        par_url[url] = [ligne]
        if url in id_vers_url.values() or str(d['id']) in id_vers_url:
            etat['faites'][url] = int(time.time()*1000)
        if vente and ligne['bon'] and ligne['bon']/vente > 0.55:
            anomalies.append({'titre': ligne['titre'], 'vente': vente, 'bon': ligne['bon'],
                              'ratio': round(ligne['bon']/vente,3), 'url': url})
    etat['faites'][cat_url] = int(time.time()*1000)
    catalogue = [l for lignes in par_url.values() for l in lignes]
    cats_lues[cat_url] = {'luLe': lu_le, 'numFound': num_found, 'docs': len(docs),
                          'matchedInventaire': matched, 'nouvellesLignes': nouvelles}
    save('rebuy-rachats.json', catalogue)
    save('rebuy-fullscan-etat.json', etat)
    save('rebuy-categories-lues.json', cats_lues)
    def ech(v): return str('' if v is None else v).replace(';',',').replace('\n',' ')
    lignes_csv = ['titre;categorie;variante;vente;correct;bon;tresBon;commeNeuf;url;luLe']
    for l in catalogue:
        lignes_csv.append(';'.join(ech(l.get(k)) for k in
            ['titre','categorie','variante','vente','correct','bon','tresBon','commeNeuf','url','luLe']))
    tmp = os.path.join(BASE, 'rebuy-rachats.csv.tmp')
    open(tmp,'w',encoding='utf-8').write('\n'.join(lignes_csv))
    os.replace(tmp, os.path.join(BASE,'rebuy-rachats.csv'))
    print(json.dumps({'categorie': cat_url, 'numFound': num_found, 'docs': len(docs),
        'matchedInventaire': matched, 'nouvelles': nouvelles, 'maj': maj,
        'catalogueLignes': len(catalogue), 'faitesInventaire': sum(1 for u in etat['faites'] if u in set(urls)),
        'anomalies': anomalies}, ensure_ascii=False))

if __name__ == '__main__': main()
