window.SURVEYS = [
  ['1981–82','NHAP/NHAP81_CIR_75cm'],
  ['1995','TOP/TOP96_BW_CIR_1m'],
  ['2004','NAIP/NAIP04_CIR_1m'],
  ['2012','NAIP/NAIP12_NCCIR_1m'],
  ['2018','NAIP/NAIP18_NCCIR_60cm'],
  ['2022','NAIP/NAIP22_NCCIR_60cm']
].map(([label,service],i) => ({
  label, service: 'https://imagery.geographic.texas.gov/server/rest/services/'+service+'/ImageServer',
  overview:'buildings/photos/survey-'+i+'-overview.webp', campus:'buildings/photos/survey-'+i+'-campus.webp'
}));
