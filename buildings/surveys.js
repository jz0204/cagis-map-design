/* Keep the original tile identifiers stable as earlier or later surveys are added. */
(() => {
  const legacy = [
    [1982,'1981–82','NHAP/NHAP81_CIR_75cm'],[1995,'1995','TOP/TOP96_BW_CIR_1m'],
    [2004,'2004','NAIP/NAIP04_CIR_1m'],[2012,'2012','NAIP/NAIP12_NCCIR_1m'],
    [2018,'2018','NAIP/NAIP18_NCCIR_60cm'],[2022,'2022','NAIP/NAIP22_NCCIR_60cm']
  ].map(([year,label,service],i)=>({
    year,label,legacyId:i,span:3072,pixels:1536,
    service:'https://imagery.geographic.texas.gov/server/rest/services/'+service+'/ImageServer',
    overview:'buildings/photos/survey-'+i+'-overview.webp',campus:'buildings/photos/survey-'+i+'-campus.webp'
  }));
  const naip=window.RECENT_IMAGERY;
  const recent={...naip,year:2024,label:'2024',tileDir:'buildings/recent/'};
  window.SURVEYS=[...window.MUNICIPAL_FLIGHTS,...legacy,recent].sort((a,b)=>a.year-b.year);
})();
