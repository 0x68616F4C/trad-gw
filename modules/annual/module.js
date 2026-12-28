return {
  calc({output,inputs:{funding}}) {
    return funding.map(({at,v:{rate,hours}})=>({at,v:{value:output === "hours" ? hours : rate*100*365*24/hours}}));
  }
};
