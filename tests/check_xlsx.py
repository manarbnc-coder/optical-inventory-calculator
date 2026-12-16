# Lit un export XLSX avec openpyxl (lecteur indépendant) et affiche les valeurs clés.
import sys, openpyxl
wb = openpyxl.load_workbook(sys.argv[1])
print('SHEETS=' + '|'.join(wb.sheetnames))
rows = lambda name: list(wb[name].iter_rows(values_only=True))
summary = {r[0]: r[1] for r in rows('Résumé') if r and r[0]}
print('TOTAL=%s' % summary['Total confirmé (lunettes)'])
brand = {r[0]: r[-1] for r in rows('Par marque')[1:] if r and r[0]}
print('RAYBAN=%s' % brand.get('Ray-Ban'))
types = {r[0]: r[1] for r in rows('Médical vs Solaire')[1:] if r and r[0]}
print('MEDICAL=%s' % types.get('Médical'))
print('SOLAIRE=%s' % types.get('Solaire'))
prog = {r[1]: r[4] for r in rows('Avancement')[1:] if r and r[1]}
print('E3_INCLUDED=%s' % prog.get('E3'))
