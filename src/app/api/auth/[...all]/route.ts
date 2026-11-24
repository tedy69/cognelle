import { getAuth } from "@/server/auth";
import { routeError } from "@/server/errors";

async function auth(request: Request) {
  try {
    return await getAuth().handler(request);
  } catch (error) {
    return routeError(error);
  }
}

export { auth as GET, auth as POST };
