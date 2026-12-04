/* Open the same LOT editor from the list and dashboard. */
const IqcLotActions = (() => {
  async function edit(id) {
    try {
      showPage('iqc');
      return await editLot(id);
    }catch(e){alert(e.message||e);return false;}
  }
  return {edit};
})();
