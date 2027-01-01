#!/usr/bin/env python3
"""Parse une fiche produit Rebuy (variants purchasePrice) et fusionne
dans data/rebuy-rachats.json/.csv + état. Usage:
  rebuy-fiche.py <html> <url_fiche>
Sortie: une ligne JSON de stats."""
import json, re, sys, os, time, html as htmlmod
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

def main():
    html_path, url = sys.argv[1], sys.argv[2]
    page = open(html_path, encoding='utf-8', errors='ignore').read()
    urls = load('rebuy-urls.json', [])
    etat = load('rebuy-fullscan-etat.json', {'faites':{},'echecs':{},'bloqueJusqua':0,'backoffMs':1800000,'anomaliesVues':{}})
    catalogue = load('rebuy-rachats.json', [])
    par_url = {}
    for l in catalogue: par_url.setdefault(l['url'], []).append(l)
    lu_le = datetime.now(timezone.utc).isoformat().replace('+00:00','Z')
    m = re.search(r'og:title" content="([^"]+)"', page)
    titre = htmlmod.unescape(m.group(1)) if m else url.rsplit('/',1)[-1]
    titre = re.sub(r'^Reprise de votre ', '', titre)
    titre = re.sub(r' – rebuy$', '', titre).strip()
    prix, autres, vente = {}, {}, None
    for lab, price, purchase in re.findall(
            r'"price":(\d+),"purchasePrice":(\d+)[^}]*?"label":"(A\d)"', page):
        pass
    for v in re.finditer(r'\{"quantity":\d+,"fullBatteryQuantity":\d+,"price":(\d+),"purchasePrice":(\d+)[^}]*?"label":"(A\d)"\}', page):
        price, purchase, lab = int(v.group(1)), int(v.group(2)), v.group(3)
        if lab in ('A1','A2','A3','A4'):
            prix[lab] = round(purchase/100, 2)
            if lab == 'A1': vente = round(price/100, 2)
        else:
            autres[lab] = round(purchase/100, 2)
    nouvelles = maj = 0
    anomalies = []
    if prix:
        ligne = {
            'titre': titre,
            'categorie': url.rstrip('/').split('/')[-2] if url.count('/') > 3 else 'fiche',
            'variante': 'standard',
            'vente': vente,
            'correct': prix.get('A4'), 'bon': prix.get('A3'),
            'tresBon': prix.get('A2'), 'commeNeuf': prix.get('A1'),
            'autresPrix': autres, 'sourcePrix': 'purchasePrice-fiche',
            'url': url, 'luLe': lu_le,
        }
        if url in par_url: maj = 1
        else: nouvelles = 1
        par_url[url] = [ligne]
        if vente and ligne['bon'] and ligne['bon']/vente > 0.55:
            anomalies.append({'titre': titre, 'vente': vente, 'bon': ligne['bon'],
                              'ratio': round(ligne['bon']/vente,3), 'url': url})
    etat['faites'][url] = int(time.time()*1000)
    catalogue = [l for lignes in par_url.values() for l in lignes]
    save('rebuy-rachats.json', catalogue)
    save('rebuy-fullscan-etat.json', etat)
    def ech(v): return str('' if v is None else v).replace(';',',').replace('\n',' ')
    lignes_csv = ['titre;categorie;variante;vente;correct;bon;tresBon;commeNeuf;url;luLe']
    for l in catalogue:
        lignes_csv.append(';'.join(ech(l.get(k)) for k in
            ['titre','categorie','variante','vente','correct','bon','tresBon','commeNeuf','url','luLe']))
    tmp = os.path.join(BASE, 'rebuy-rachats.csv.tmp')
    open(tmp,'w',encoding='utf-8').write('\n'.join(lignes_csv))
    os.replace(tmp, os.path.join(BASE,'rebuy-rachats.csv'))
    print(json.dumps({'fiche': url, 'prix': prix, 'vente': vente,
        'nouvelles': nouvelles, 'maj': maj,
        'catalogueLignes': len(catalogue),
        'faitesInventaire': sum(1 for u in etat['faites'] if u in set(urls)),
        'anomalies': anomalies}, ensure_ascii=False))

if __name__ == '__main__': main()
