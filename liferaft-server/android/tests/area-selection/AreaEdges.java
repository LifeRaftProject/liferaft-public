package page.liferaft.host;
import page.liferaft.host.AreaSelection.*;
import static page.liferaft.host.AreaSelection.Coverage.*;
public class AreaEdges {
 static int count,failed;
 static void check(boolean ok,String label){count++;if(!ok){failed++;System.out.println("FAIL "+label);}}
 public static void main(String[] args){
  AreaSelection s=new AreaSelection(new Point(0,0));
  for(Unit u:Unit.values()){
   double lim=AreaSelection.MAX_METRES/(u==Unit.MILES?1609.344:1000);
   for(double x:new double[]{Double.MIN_VALUE,Math.nextDown(lim),lim,Math.nextUp(lim)}){
    boolean accepted=true;
    try{s.chooseRadius(x,u);}catch(IllegalArgumentException e){accepted=false;}
    System.out.println(u+" "+x+" accepted="+accepted+" metres="+(accepted?s.area().radiusMetres:"-"));
    check(accepted==(x<=lim),u+" boundary "+x);
   }
  }
  Request r=s.beginReview();
  check(s.finishReview(null,FULL,1L)==null,"null request");
  boolean threw=false;
  try{s.finishReview(r,null,1L);}catch(NullPointerException e){threw=true;}
  check(threw,"null coverage throws");
  check(s.finishReview(r,FULL,1L)==null,"invalid callback consumed");
  check(s.coverage()==UNKNOWN && s.estimatedBytes()==null,"no applied result");
  Review p=s.finishReview(s.beginReview(),PARTIAL,0L);
  s.setDisplayUnit(Unit.KILOMETRES);
  s.moveViewport(new Viewport(new Point(0,1),2));
  check(!s.canConfirm(p,false)&&s.canConfirm(p,true),"partial zero acknowledgement");
  check(s.confirm(p,true)==p.area,"first confirmation");
  check(!s.canConfirm(p,true),"consumed");
  boolean blocked=false;
  try{s.confirm(p,true);}catch(IllegalStateException e){blocked=true;}
  check(blocked,"second confirmation blocked");
  check(!s.canConfirm(s.finishReview(s.beginReview(),UNKNOWN,0L),true),"unknown zero");
  System.out.println(count+" checks, "+failed+" failed");
  if(failed!=0)System.exit(1);
 }
}