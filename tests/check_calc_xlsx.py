# Lit l'export de la calculatrice avec openpyxl (lecteur indépendant) et affiche les valeurs clés.
import sys, openpyxl
wb = openpyxl.load_workbook(sys.argv[1])
print('SHEETS=' + '|'.join(wb.sheetnames))
res = {r[0]: r[1] for r in wb['Résultat'].iter_rows(values_only=True) if r and r[0]}
print('MARQUE=%s' % res['Marque']); print('CIBLE=%s' % res['Cible']); print('TYPE=%s' % res['Type'])
print('TOTAL=%s' % res['Total (lunettes)'])
lines = [r for r in list(wb['Lignes détaillées'].iter_rows(values_only=True))[1:] if r[0] != 'Total']
print('LIGNES=' + ','.join('%s:%s' % (r[1], r[5]) for r in lines))
print('LIGNES_SOMME=%s' % sum(r[5] for r in lines))
for r in list(wb['Non inclus'].iter_rows(values_only=True))[1:]:
    print('NON_INCLUS_%s=%s' % (r[0], r[3]))
