return {
  calc({inputs:{funding}}) {
    return funding.map(({at,v:{rate,hours}})=>({at,v:{value:rate*100*365*24/hours}}));
  }
};
